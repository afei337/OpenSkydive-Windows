use super::*;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::{Duration, Instant};

fn sleeper() -> Pool {
    // A line "<ms> <tag>" sleeps ms and replies tag with the worker's own counter.
    Pool::start(
        4,
        || 0usize,
        |n: &mut usize, line: &str| {
            *n += 1;
            let (ms, tag) = line.split_once(' ').unwrap();
            std::thread::sleep(Duration::from_millis(ms.parse().unwrap()));
            tag.to_string()
        },
    )
}

#[test]
fn pool_runs_lines_at_once_and_matches_replies() {
    let pool = sleeper();
    let t0 = Instant::now();
    let (tx, rx) = channel();
    for (ms, tag) in [(300, "a"), (300, "b"), (300, "c"), (50, "d")] {
        let tx = tx.clone();
        assert!(pool.submit(&format!("{ms} {tag}"), move |r| tx.send((r, t0.elapsed())).unwrap()));
    }
    let got: Vec<_> = (0..4).map(|_| rx.recv().unwrap()).collect();
    assert_eq!(got[0].0, "d", "the short line answers first, not behind the long ones");
    let mut tags: Vec<_> = got.iter().map(|g| g.0.clone()).collect();
    tags.sort();
    assert_eq!(tags, ["a", "b", "c", "d"]);
    let total = got.iter().map(|g| g.1).max().unwrap();
    assert!(total < Duration::from_millis(550), "three 300 ms lines overlapped: {total:?}");
}

#[test]
fn pool_call_waits_for_its_reply() {
    assert_eq!(sleeper().call("10 x").as_deref(), Some("x"));
}

#[test]
fn key_locks_serialise_one_key_and_not_two() {
    let locks = Arc::new(KeyLocks::<u32>::new());
    let run = |keys: [u32; 2]| {
        let t0 = Instant::now();
        let hs: Vec<_> = keys
            .into_iter()
            .map(|k| {
                let l = locks.clone();
                std::thread::spawn(move || l.with(&k, || std::thread::sleep(Duration::from_millis(200))))
            })
            .collect();
        hs.into_iter().for_each(|h| h.join().unwrap());
        t0.elapsed()
    };
    assert!(run([1, 1]) >= Duration::from_millis(390), "one process: gestures alternate whole");
    assert!(run([1, 2]) < Duration::from_millis(350), "two processes never wait for each other");
}

static GATE_A: Gate = Gate::new();

#[test]
fn gate_shared_holds_overlap_and_exclusive_waits_for_them() {
    let inside = Arc::new(AtomicUsize::new(0));
    let peak = Arc::new(AtomicUsize::new(0));
    let hs: Vec<_> = (0..3)
        .map(|_| {
            let (inside, peak) = (inside.clone(), peak.clone());
            std::thread::spawn(move || {
                let _s = GATE_A.shared();
                let now = inside.fetch_add(1, Ordering::SeqCst) + 1;
                peak.fetch_max(now, Ordering::SeqCst);
                std::thread::sleep(Duration::from_millis(150));
                inside.fetch_sub(1, Ordering::SeqCst);
            })
        })
        .collect();
    std::thread::sleep(Duration::from_millis(30));
    let t0 = Instant::now();
    {
        let _x = GATE_A.exclusive();
        assert_eq!(inside.load(Ordering::SeqCst), 0, "exclusive never overlaps a shared hold");
    }
    assert!(t0.elapsed() >= Duration::from_millis(80));
    hs.into_iter().for_each(|h| h.join().unwrap());
    assert!(peak.load(Ordering::SeqCst) >= 2, "background holds ran together");
}

static GATE_B: Gate = Gate::new();

#[test]
fn gate_upgrade_from_shared_does_not_deadlock_and_reshares() {
    let _s = GATE_B.shared();
    {
        let _x = GATE_B.exclusive();
        // Another thread cannot take it shared while this one holds it alone.
        let other = std::thread::spawn(|| GATE_B.0.try_read().is_ok()).join().unwrap();
        assert!(!other);
    }
    // Shared again: another thread may share, nobody may take it alone.
    assert!(std::thread::spawn(|| GATE_B.0.try_read().is_ok()).join().unwrap());
    assert!(std::thread::spawn(|| GATE_B.0.try_write().is_ok()).join().map(|ok| !ok).unwrap());
    drop(_s);
    assert!(std::thread::spawn(|| GATE_B.0.try_write().is_ok()).join().unwrap());
}

#[test]
fn inflight_waits_for_the_last_reply() {
    let f = Arc::new(Inflight::default());
    f.enter();
    f.enter();
    let g = f.clone();
    let h = std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(50));
        g.leave();
        std::thread::sleep(Duration::from_millis(50));
        g.leave();
    });
    let t0 = Instant::now();
    f.wait_zero();
    assert!(t0.elapsed() >= Duration::from_millis(90));
    h.join().unwrap();
}
