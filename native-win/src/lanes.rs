//! Overlapping requests, platform-neutral so `cargo test` covers it on any host (mirrors the
//! macOS helper's SocketServer, InputGate and GestureLocks):
//! - `Pool`: a fixed set of threads that run request lines at once; each thread owns its state.
//! - `Gate`: background input shares it; anything that takes the foreground (brief focus, a launch,
//!   a restore that activates) holds it alone, so no request restores over another's focus take.
//! - `KeyLocks`: one gesture at a time per process, so two plans on one app alternate whole.
//! - `Inflight`: a connection closes only after its last reply is out.
//!
//! Lock order: a process's gesture lock, then the gate. A thread that holds the gate shared may
//! take it exclusive (`Gate::exclusive` releases its shared hold first), so the gesture lock must
//! come first: otherwise a shared holder waiting for that gesture lock would block the upgrade.

use std::cell::RefCell;
use std::collections::HashMap;
use std::hash::Hash;
use std::sync::mpsc::{channel, Receiver, Sender};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, RwLock, RwLockReadGuard, RwLockWriteGuard};

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

type Done = Box<dyn FnOnce(String) + Send>;

struct Job {
    line: String,
    done: Done,
}

/// Threads that run request lines concurrently. `init` builds each thread's own state on that
/// thread (COM objects that must not cross threads); `handle` turns one line into its reply.
#[derive(Clone)]
pub struct Pool {
    tx: Sender<Job>,
}

impl Pool {
    pub fn start<S, I, H>(threads: usize, init: I, handle: H) -> Pool
    where
        S: 'static,
        I: Fn() -> S + Send + Sync + 'static,
        H: Fn(&mut S, &str) -> String + Send + Sync + 'static,
    {
        let (tx, rx) = channel::<Job>();
        let rx: Arc<Mutex<Receiver<Job>>> = Arc::new(Mutex::new(rx));
        let init = Arc::new(init);
        let handle = Arc::new(handle);
        for i in 0..threads.max(1) {
            let (rx, init, handle) = (rx.clone(), init.clone(), handle.clone());
            std::thread::Builder::new()
                .name(format!("osd-worker-{i}"))
                .spawn(move || {
                    let mut state = init();
                    loop {
                        // The receiver lock is held only while waiting for the next job.
                        let job = match lock(&rx).recv() {
                            Ok(j) => j,
                            Err(_) => return,
                        };
                        let reply = handle(&mut state, &job.line);
                        (job.done)(reply);
                    }
                })
                .expect("worker thread");
        }
        Pool { tx }
    }

    /// Queues one line; `done` gets its reply on the worker thread. False when the pool stopped.
    pub fn submit(&self, line: &str, done: impl FnOnce(String) + Send + 'static) -> bool {
        self.tx.send(Job { line: line.to_string(), done: Box::new(done) }).is_ok()
    }

    /// Runs one line and waits for its reply.
    #[cfg_attr(not(test), allow(dead_code))]
    pub fn call(&self, line: &str) -> Option<String> {
        let (rtx, rrx) = channel();
        if !self.submit(line, move |r| {
            let _ = rtx.send(r);
        }) {
            return None;
        }
        rrx.recv().ok()
    }
}

thread_local! {
    static HELD: RefCell<Option<RwLockReadGuard<'static, ()>>> = const { RefCell::new(None) };
}

/// Shared by background input, held alone by whatever takes the foreground.
pub struct Gate(RwLock<()>);

pub struct SharedHold;

impl Drop for SharedHold {
    fn drop(&mut self) {
        HELD.with(|h| h.borrow_mut().take());
    }
}

pub struct ExclusiveHold {
    guard: Option<RwLockWriteGuard<'static, ()>>,
    gate: &'static Gate,
    reshare: bool,
}

impl Drop for ExclusiveHold {
    fn drop(&mut self) {
        self.guard.take();
        if self.reshare {
            let g = self.gate.0.read().unwrap_or_else(|e| e.into_inner());
            HELD.with(|h| *h.borrow_mut() = Some(g));
        }
    }
}

impl Gate {
    pub const fn new() -> Gate {
        Gate(RwLock::new(()))
    }

    /// Holds the gate shared until the returned value drops. One shared hold per thread.
    pub fn shared(&'static self) -> SharedHold {
        let g = self.0.read().unwrap_or_else(|e| e.into_inner());
        HELD.with(|h| *h.borrow_mut() = Some(g));
        SharedHold
    }

    /// Holds the gate alone. A shared hold of this thread is released first and taken again when
    /// the returned value drops, so background input that turns out to need the front upgrades.
    pub fn exclusive(&'static self) -> ExclusiveHold {
        let reshare = HELD.with(|h| h.borrow_mut().take()).is_some();
        let guard = self.0.write().unwrap_or_else(|e| e.into_inner());
        ExclusiveHold { guard: Some(guard), gate: self, reshare }
    }
}

/// One lock per key (a process id), made on first use.
pub struct KeyLocks<K> {
    map: Mutex<HashMap<K, Arc<Mutex<()>>>>,
}

impl<K: Eq + Hash + Clone> KeyLocks<K> {
    pub fn new() -> Self {
        KeyLocks { map: Mutex::new(HashMap::new()) }
    }

    pub fn with<T>(&self, key: &K, f: impl FnOnce() -> T) -> T {
        let l = lock(&self.map).entry(key.clone()).or_insert_with(|| Arc::new(Mutex::new(()))).clone();
        let _held = lock(&l);
        f()
    }
}

/// Requests of one connection that have not replied yet.
#[derive(Default)]
pub struct Inflight {
    n: Mutex<usize>,
    zero: Condvar,
}

impl Inflight {
    pub fn enter(&self) {
        *lock(&self.n) += 1;
    }

    pub fn leave(&self) {
        let mut n = lock(&self.n);
        *n = n.saturating_sub(1);
        if *n == 0 {
            self.zero.notify_all();
        }
    }

    pub fn wait_zero(&self) {
        let mut n = lock(&self.n);
        while *n > 0 {
            n = self.zero.wait(n).unwrap_or_else(|e| e.into_inner());
        }
    }
}

#[cfg(test)]
#[path = "lanes_test.rs"]
mod tests;
