//! OpenSkydive Windows input spike: measures which background input methods land on which
//! surfaces without moving the cursor or changing foreground / focus. Writes JSONL.
//!
//! Usage: osd-input-spike <run|dump> <work dir> [--only a,b] [--cursor <Cursor.exe>] [--ops click,type,...]

mod cover;
mod keys;
mod mouse;
mod msaa;
mod pixel;
mod probe;
mod rows;
mod setup;
mod surfaces;
mod uia;

use rows::{measure, Out, Row};
use std::thread::sleep;
use std::time::Duration;
use windows::Win32::Foundation::HWND;
use windows::Win32::System::Com::{CoInitializeEx, COINIT_MULTITHREADED};
use windows::Win32::UI::HiDpi::{SetProcessDpiAwarenessContext, DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2};
use windows::Win32::UI::WindowsAndMessaging::{GetSystemMetrics, SM_CXSCREEN, SM_CYSCREEN};

fn arg(a: &[String], k: &str) -> Option<String> {
    a.iter().position(|x| x == k).and_then(|i| a.get(i + 1).cloned())
}

fn main() {
    let a: Vec<String> = std::env::args().collect();
    let mode = a.get(1).cloned().unwrap_or_default();
    let dir = a.get(2).cloned().expect("work dir");
    let only = arg(&a, "--only");
    let ops = arg(&a, "--ops").unwrap_or("click,type,drag,scroll,key".into());
    let cursor = arg(&a, "--cursor").unwrap_or_default();
    if let Some(m) = arg(&a, "--methods") {
        std::env::set_var("OSD_METHODS", m);
    }
    unsafe {
        let _ = SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
    }
    let mut out = Out { f: std::fs::File::create(format!("{dir}\\{mode}.jsonl")).expect("out file") };
    out.line(&probe::header());
    let (sw, sh) = unsafe { (GetSystemMetrics(SM_CXSCREEN), GetSystemMetrics(SM_CYSCREEN)) };
    let cover = cover::start((sw - 420, sh - 380, 360, 280));
    let opened = setup::open_all(&dir, &cursor, &only);
    let (cw, ch) = ((sw - 440) / 3, (sh - 60) / 2);
    for (i, o) in opened.iter().enumerate() {
        let (x, y) = ((i as i32 % 3) * cw, (i as i32 / 3) * ch);
        let fixed = o.name == "charmap";
        setup::place(o.hwnd, x, y, if fixed { 0 } else { cw - 10 }, ch - 10);
        out.line(&format!("{{\"opened\":{},\"hwnd\":{},\"class\":{},\"title\":{}}}", rows::esc(o.name),
            o.hwnd.0 as isize, rows::esc(&mouse::class(o.hwnd)), rows::esc(&setup::title(o.hwnd))));
    }
    sleep(Duration::from_millis(1500));
    out.line(&format!("{{\"cover_foreground\":{}}}", rows::esc(cover.take_foreground())));
    let u = uia::Uia::new();
    for o in &opened {
        // UWP and Electron content trees load after the frame window appears
        let t = std::time::Instant::now();
        while surfaces::click_target(o.name, &u, o.hwnd).is_none() && t.elapsed().as_secs() < 20 {
            sleep(Duration::from_millis(500));
        }
        out.line(&format!("{{\"ready\":{},\"ms\":{}}}", rows::esc(o.name), t.elapsed().as_millis()));
    }
    if mode == "dump" {
        for o in &opened {
            let _ = std::fs::write(format!("{dir}\\dump-{}.txt", o.name), dump(&u, o.hwnd));
        }
    } else {
        for op in ops.split(',') {
            for o in &opened {
                run_op(&mut out, &cover, &u, op, o.name, o.hwnd);
            }
        }
    }
    cover.go_home();
    if a.iter().any(|x| x == "--keep") {
        return;
    }
    for o in &opened {
        if o.name == "notepad" {
            // save the scratch file so Notepad keeps no unsaved session state behind
            let _ = keys::key("keystate", o.hwnd, "ctrl+s");
            sleep(Duration::from_millis(800));
        }
        setup::close(o.hwnd);
    }
}

fn run_op(out: &mut Out, cover: &cover::Cover, u: &uia::Uia, op: &str, s: &str, h: HWND) {
    let read = || surfaces::read(s, u, h);
    match op {
        "click" => {
            for m in mouse::CLICK_METHODS {
                for covered in [false, true] {
                    surfaces::reset(s, u, h);
                    sleep(Duration::from_millis(300));
                    let Some(((x, y), label)) = surfaces::click_target(s, u, h) else {
                        out.line(&format!("{{\"op\":\"click\",\"surface\":\"{s}\",\"error\":\"no target\"}}"));
                        return;
                    };
                    if covered { cover.over(x, y) } else { cover.go_home() }
                    let detail = format!("at {x},{y} {label}");
                    let row = Row { op, surface: s, method: m, covered, detail: &detail };
                    measure(out, cover, h, row, &mut || mouse::click(m, u, h, x, y), &read,
                        &|b, a| surfaces::click_ok(s, b, a, &label));
                    cover.go_home();
                }
            }
        }
        "type" => {
            let prep = surfaces::prepare_type(s, u, h);
            out.line(&format!("{{\"prepare_type\":\"{s}\",\"note\":{}}}", rows::esc(&prep)));
            for m in keys::TEXT_METHODS {
                surfaces::reset(s, u, h);
                let text = surfaces::type_text(s);
                let row = Row { op, surface: s, method: m, covered: false, detail: text };
                measure(out, cover, h, row, &mut || keys::type_text(m, u, h, text), &read,
                    &|b, a| surfaces::type_ok(s, b, a));
            }
        }
        "drag" => {
            let Some((from, to)) = surfaces::drag_points(s, u, h) else { return };
            let row = Row { op, surface: s, method: "post-child", covered: false, detail: "" };
            measure(out, cover, h, row, &mut || {
                let c = mouse::child_at(h, from.0, from.1);
                mouse::post_drag(c, from, to);
                Ok(mouse::class(c))
            }, &read, &|b, a| surfaces::count_of(a, "sel=") > 0 && a != b);
        }
        "scroll" => {
            let Some((x, y)) = surfaces::scroll_point(s, u, h) else { return };
            let pos = || surfaces::scroll_pos(s, u, h);
            for m in ["wheel-post", "uia-scroll"] {
                for covered in [false, true] {
                    if covered { cover.over(x, y) } else { cover.go_home() }
                    let row = Row { op, surface: s, method: m, covered, detail: "down 3 notches / 1 page" };
                    measure(out, cover, h, row, &mut || match m {
                        "wheel-post" => { let c = mouse::child_at(h, x, y); mouse::post_wheel(c, x, y, 3); Ok(mouse::class(c)) }
                        _ => u.at_point_in(h, x, y).and_then(|e| uia::scroll(u, &e, true)).map(String::from).ok_or("no ScrollPattern".into()),
                    }, &pos, &|b, a| b != a && a != "<none>");
                    cover.go_home();
                }
            }
        }
        "key" => keys_rows(out, cover, u, s, h),
        _ => {}
    }
}

fn keys_rows(out: &mut Out, cover: &cover::Cover, u: &uia::Uia, s: &str, h: HWND) {
    let specs: &[&str] = match s {
        "calc" => &["Escape"],
        "notepad" | "cursor" => &["Return", "ctrl+v", "ctrl+a"],
        "charmap" => &["ctrl+a"],
        _ => &[],
    };
    let read = || surfaces::read(s, u, h);
    for spec in specs {
        for m in keys::KEY_METHODS {
            if s == "calc" {
                surfaces::reset(s, u, h);
                if let Some(e) = u.by_id(h, "num5Button") { uia::act(&e); }
            }
            let row = Row { op: "key", surface: s, method: m, covered: false, detail: spec };
            let spec2 = spec.to_string();
            measure(out, cover, h, row, &mut || {
                if spec2 == "ctrl+v" { probe::clip_set("OSDMARK"); }
                keys::key(m, h, &spec2)
            }, &read, &|b, a| match spec2.as_str() {
                "Escape" => b.contains('5') && !a.contains('5'),
                "Return" => surfaces::count_of(a, "cr=") > surfaces::count_of(b, "cr="),
                "ctrl+v" => surfaces::count_of(a, "text~") > surfaces::count_of(b, "text~"),
                _ => { let l = surfaces::count_of(a, "len="); l > 0 && surfaces::count_of(a, "sel=") >= l - 1 }
            });
        }
    }
}

fn dump(u: &uia::Uia, h: HWND) -> String {
    let mut s = String::new();
    let Ok(walker) = (unsafe { u.a.ControlViewWalker() }) else { return s };
    fn rec(w: &windows::Win32::UI::Accessibility::IUIAutomationTreeWalker, e: &uia::El, d: usize, s: &mut String) {
        if d > 14 || s.len() > 120_000 { return; }
        let r = uia::rect(e);
        s.push_str(&format!("{}{} [{},{},{},{}]\n", "  ".repeat(d), uia::describe(e), r.left, r.top, r.right, r.bottom));
        let mut c = unsafe { w.GetFirstChildElement(e) }.ok();
        while let Some(x) = c {
            rec(w, &x, d + 1, s);
            c = unsafe { w.GetNextSiblingElement(&x) }.ok();
        }
    }
    if let Some(root) = u.root(h) { rec(&walker, &root, 0, &mut s); }
    s
}
