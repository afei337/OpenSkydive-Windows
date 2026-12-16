//! Small UI Automation helpers: lookup, readback and pattern actions.

use windows::core::BSTR;
use windows::Win32::Foundation::{HWND, POINT, RECT};
use windows::Win32::System::Com::{CoCreateInstance, CLSCTX_INPROC_SERVER};
use windows::Win32::System::Variant::VARIANT;
use windows::Win32::UI::Accessibility::*;

pub struct Uia {
    pub a: IUIAutomation,
}

pub type El = IUIAutomationElement;

impl Uia {
    pub fn new() -> Uia {
        let a: IUIAutomation = unsafe { CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER) }
            .expect("CUIAutomation");
        Uia { a }
    }

    pub fn root(&self, hwnd: HWND) -> Option<El> {
        unsafe { self.a.ElementFromHandle(hwnd).ok() }
    }

    pub fn by_id(&self, hwnd: HWND, id: &str) -> Option<El> {
        self.find(hwnd, UIA_AutomationIdPropertyId, id)
    }

    pub fn by_name(&self, hwnd: HWND, name: &str) -> Option<El> {
        self.find(hwnd, UIA_NamePropertyId, name)
    }

    fn find(&self, hwnd: HWND, prop: UIA_PROPERTY_ID, v: &str) -> Option<El> {
        unsafe {
            let cond = self.a.CreatePropertyCondition(prop, &VARIANT::from(BSTR::from(v))).ok()?;
            self.root(hwnd)?.FindFirst(TreeScope_Descendants, &cond).ok()
        }
    }

    pub fn all_of_type(&self, hwnd: HWND, ct: UIA_CONTROLTYPE_ID) -> Vec<El> {
        unsafe {
            let Ok(cond) = self.a.CreatePropertyCondition(UIA_ControlTypePropertyId, &VARIANT::from(ct.0))
            else { return vec![] };
            let Some(root) = self.root(hwnd) else { return vec![] };
            let Ok(arr) = root.FindAll(TreeScope_Descendants, &cond) else { return vec![] };
            let n = arr.Length().unwrap_or(0);
            (0..n).filter_map(|i| arr.GetElement(i).ok()).collect()
        }
    }

    pub fn first_of_type(&self, hwnd: HWND, ct: UIA_CONTROLTYPE_ID) -> Option<El> {
        self.all_of_type(hwnd, ct).into_iter().next()
    }

    /// Hit test by z-order (what `ElementFromPoint` does).
    pub fn at_point(&self, x: i32, y: i32) -> Option<El> {
        unsafe { self.a.ElementFromPoint(POINT { x, y }).ok() }
    }

    /// Hit test inside one window only, ignoring other windows on top: deepest descendant
    /// whose bounding rectangle holds the point.
    pub fn at_point_in(&self, hwnd: HWND, x: i32, y: i32) -> Option<El> {
        unsafe {
            let walker = self.a.ControlViewWalker().ok()?;
            let mut cur = self.root(hwnd)?;
            'down: for _ in 0..60 {
                let mut child = walker.GetFirstChildElement(&cur).ok();
                while let Some(c) = child {
                    let r = c.CurrentBoundingRectangle().unwrap_or_default();
                    if x >= r.left && x < r.right && y >= r.top && y < r.bottom {
                        cur = c;
                        continue 'down;
                    }
                    child = walker.GetNextSiblingElement(&c).ok();
                }
                break;
            }
            Some(cur)
        }
    }
}

pub fn rect(e: &El) -> RECT {
    unsafe { e.CurrentBoundingRectangle().unwrap_or_default() }
}

pub fn centre(e: &El) -> (i32, i32) {
    let r = rect(e);
    ((r.left + r.right) / 2, (r.top + r.bottom) / 2)
}

pub fn name(e: &El) -> String {
    unsafe { e.CurrentName().map(|b| b.to_string()).unwrap_or_default() }
}

pub fn describe(e: &El) -> String {
    unsafe {
        let ct = e.CurrentControlType().map(|c| c.0).unwrap_or(0);
        let id = e.CurrentAutomationId().map(|b| b.to_string()).unwrap_or_default();
        format!("{}:{}:{}", ct, id, name(e))
    }
}

pub fn value(e: &El) -> Option<String> {
    unsafe {
        if let Ok(v) = e.GetCurrentPatternAs::<IUIAutomationValuePattern>(UIA_ValuePatternId) {
            return v.CurrentValue().ok().map(|b| b.to_string());
        }
        None
    }
}

pub fn text(e: &El) -> Option<String> {
    unsafe {
        if let Ok(t) = e.GetCurrentPatternAs::<IUIAutomationTextPattern>(UIA_TextPatternId) {
            return t.DocumentRange().ok()?.GetText(-1).ok().map(|b| b.to_string());
        }
        value(e)
    }
}

pub fn selection_text(e: &El) -> Option<String> {
    unsafe {
        let t = e.GetCurrentPatternAs::<IUIAutomationTextPattern>(UIA_TextPatternId).ok()?;
        let s = t.GetSelection().ok()?;
        if s.Length().ok()? == 0 {
            return Some(String::new());
        }
        s.GetElement(0).ok()?.GetText(-1).ok().map(|b| b.to_string())
    }
}

pub fn set_value(e: &El, v: &str) -> bool {
    unsafe {
        e.GetCurrentPatternAs::<IUIAutomationValuePattern>(UIA_ValuePatternId)
            .and_then(|p| p.SetValue(&BSTR::from(v)))
            .is_ok()
    }
}

pub fn selected(e: &El) -> bool {
    unsafe {
        e.GetCurrentPatternAs::<IUIAutomationSelectionItemPattern>(UIA_SelectionItemPatternId)
            .and_then(|p| p.CurrentIsSelected())
            .map(|b| b.as_bool())
            .unwrap_or(false)
    }
}

pub fn vscroll(e: &El) -> Option<f64> {
    unsafe {
        let p = e.GetCurrentPatternAs::<IUIAutomationScrollPattern>(UIA_ScrollPatternId).ok()?;
        p.CurrentVerticalScrollPercent().ok()
    }
}

/// Default action in the contract's order; returns the pattern used.
pub fn act(e: &El) -> Option<&'static str> {
    unsafe {
        if let Ok(p) = e.GetCurrentPatternAs::<IUIAutomationInvokePattern>(UIA_InvokePatternId) {
            if p.Invoke().is_ok() { return Some("invoke") }
        }
        if let Ok(p) = e.GetCurrentPatternAs::<IUIAutomationTogglePattern>(UIA_TogglePatternId) {
            if p.Toggle().is_ok() { return Some("toggle") }
        }
        if let Ok(p) = e.GetCurrentPatternAs::<IUIAutomationSelectionItemPattern>(UIA_SelectionItemPatternId) {
            if p.Select().is_ok() { return Some("select") }
        }
        if let Ok(p) = e.GetCurrentPatternAs::<IUIAutomationExpandCollapsePattern>(UIA_ExpandCollapsePatternId) {
            let st = p.CurrentExpandCollapseState().unwrap_or(ExpandCollapseState_Collapsed);
            let r = if st == ExpandCollapseState_Expanded { p.Collapse() } else { p.Expand() };
            if r.is_ok() { return Some("expand") }
        }
        if let Ok(p) = e.GetCurrentPatternAs::<IUIAutomationLegacyIAccessiblePattern>(UIA_LegacyIAccessiblePatternId) {
            if p.DoDefaultAction().is_ok() { return Some("legacy") }
        }
        None
    }
}

/// Scroll the nearest ancestor (or self) with ScrollPattern by one page.
pub fn scroll(u: &Uia, e: &El, down: bool) -> Option<&'static str> {
    unsafe {
        let walker = u.a.ControlViewWalker().ok()?;
        let mut cur = Some(e.clone());
        while let Some(el) = cur {
            if let Ok(p) = el.GetCurrentPatternAs::<IUIAutomationScrollPattern>(UIA_ScrollPatternId) {
                let amt = if down { ScrollAmount_LargeIncrement } else { ScrollAmount_LargeDecrement };
                if p.Scroll(ScrollAmount_NoAmount, amt).is_ok() {
                    return Some("scroll");
                }
            }
            cur = walker.GetParentElement(&el).ok();
        }
        None
    }
}

/// Nearest ancestor-or-self that has ScrollPattern.
pub fn scroller(u: &Uia, e: &El) -> Option<El> {
    unsafe {
        let walker = u.a.ControlViewWalker().ok()?;
        let mut cur = Some(e.clone());
        while let Some(el) = cur {
            if el.GetCurrentPatternAs::<IUIAutomationScrollPattern>(UIA_ScrollPatternId).is_ok() {
                return Some(el);
            }
            cur = walker.GetParentElement(&el).ok();
        }
        None
    }
}
