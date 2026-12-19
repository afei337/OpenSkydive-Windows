//! UI Automation tree of an app's main window in the AX text format, read through one
//! CacheRequest per `ax`, and the element index store the click/element ops use.

use super::apps::ResolvedApp;
use super::geom;
use super::shared::{lock, shared, Elem};
use crate::axfmt::{self, AxNode, MAX_DEPTH, MAX_ELEMENTS};
use crate::error::OpError;
use windows::core::{Interface, BSTR};
use windows::Win32::System::Com::{CoCreateInstance, CLSCTX_INPROC_SERVER};
use windows::Win32::System::Variant::VARIANT;
use windows::Win32::UI::Accessibility::*;

pub struct Uia {
    pub auto: IUIAutomation,
    cache: IUIAutomationCacheRequest,
}

const PROPS: [UIA_PROPERTY_ID; 18] = [
    UIA_ControlTypePropertyId,
    UIA_NamePropertyId,
    UIA_AutomationIdPropertyId,
    UIA_FullDescriptionPropertyId,
    UIA_HelpTextPropertyId,
    UIA_BoundingRectanglePropertyId,
    UIA_IsOffscreenPropertyId,
    UIA_IsValuePatternAvailablePropertyId,
    UIA_ValueValuePropertyId,
    UIA_IsRangeValuePatternAvailablePropertyId,
    UIA_RangeValueValuePropertyId,
    UIA_IsTogglePatternAvailablePropertyId,
    UIA_ToggleToggleStatePropertyId,
    UIA_IsInvokePatternAvailablePropertyId,
    UIA_IsExpandCollapsePatternAvailablePropertyId,
    UIA_IsSelectionItemPatternAvailablePropertyId,
    UIA_IsScrollPatternAvailablePropertyId,
    UIA_IsLegacyIAccessiblePatternAvailablePropertyId,
];

fn prop(el: &IUIAutomationElement, id: UIA_PROPERTY_ID) -> Option<VARIANT> {
    unsafe { el.GetCachedPropertyValueEx(id, true) }.ok()
}

fn flag(el: &IUIAutomationElement, id: UIA_PROPERTY_ID) -> bool {
    prop(el, id).and_then(|v| bool::try_from(&v).ok()).unwrap_or(false)
}

fn text(el: &IUIAutomationElement, id: UIA_PROPERTY_ID) -> String {
    prop(el, id).and_then(|v| BSTR::try_from(&v).ok()).map(|b| b.to_string()).unwrap_or_default()
}

fn node_of(el: &IUIAutomationElement) -> AxNode {
    let control_type = unsafe { el.CachedControlType() }.map(|c| c.0).unwrap_or(0);
    let mut description = text(el, UIA_FullDescriptionPropertyId);
    if description.is_empty() {
        description = text(el, UIA_HelpTextPropertyId);
    }
    let value = if flag(el, UIA_IsValuePatternAvailablePropertyId) {
        Some(text(el, UIA_ValueValuePropertyId))
    } else if flag(el, UIA_IsRangeValuePatternAvailablePropertyId) {
        prop(el, UIA_RangeValueValuePropertyId).and_then(|v| f64::try_from(&v).ok()).map(axfmt::number)
    } else if flag(el, UIA_IsTogglePatternAvailablePropertyId) {
        prop(el, UIA_ToggleToggleStatePropertyId).and_then(|v| i32::try_from(&v).ok()).map(|s| axfmt::toggle_state(s).to_string())
    } else {
        None
    };
    let mut actions = Vec::new();
    for (id, name) in [
        (UIA_IsInvokePatternAvailablePropertyId, "Invoke"),
        (UIA_IsTogglePatternAvailablePropertyId, "Toggle"),
        (UIA_IsExpandCollapsePatternAvailablePropertyId, "Expand"),
        (UIA_IsSelectionItemPatternAvailablePropertyId, "Select"),
        (UIA_IsScrollPatternAvailablePropertyId, "Scroll"),
    ] {
        if flag(el, id) {
            actions.push(name);
        }
    }
    AxNode {
        control_type,
        name: unsafe { el.CachedName() }.map(|b| b.to_string()).unwrap_or_default(),
        description,
        automation_id: unsafe { el.CachedAutomationId() }.map(|b| b.to_string()).unwrap_or_default(),
        value,
        actions,
    }
}

fn visible(el: &IUIAutomationElement) -> bool {
    let off = unsafe { el.CachedIsOffscreen() }.map(|b| b.as_bool()).unwrap_or(false);
    let r = unsafe { el.CachedBoundingRectangle() }.unwrap_or_default();
    !off && r.right > r.left && r.bottom > r.top
}

fn children(el: &IUIAutomationElement) -> Vec<IUIAutomationElement> {
    let Ok(arr) = (unsafe { el.GetCachedChildren() }) else { return Vec::new() };
    let n = unsafe { arr.Length() }.unwrap_or(0);
    (0..n).filter_map(|i| unsafe { arr.GetElement(i) }.ok()).collect()
}

struct Walk {
    lines: Vec<String>,
    elements: Vec<IUIAutomationElement>,
    cut: usize,
}

impl Walk {
    fn visit(&mut self, el: &IUIAutomationElement, depth: usize) {
        if self.elements.len() >= MAX_ELEMENTS {
            self.cut += 1;
            return;
        }
        let shown = depth == 0 || visible(el);
        if shown {
            self.lines.push(axfmt::format_line(depth, self.elements.len(), &node_of(el)));
            self.elements.push(el.clone());
        }
        if depth >= MAX_DEPTH {
            return;
        }
        // A hidden element's children may still be on screen (zero-size containers): keep
        // walking them at the same depth.
        let next = if shown { depth + 1 } else { depth };
        for c in children(el) {
            self.visit(&c, next);
        }
    }
}

impl Uia {
    pub fn new() -> Result<Uia, OpError> {
        let auto: IUIAutomation = unsafe { CoCreateInstance(&CUIAutomation8, None, CLSCTX_INPROC_SERVER) }?;
        if let Ok(a2) = auto.cast::<IUIAutomation2>() {
            unsafe {
                let _ = a2.SetConnectionTimeout(2000);
                let _ = a2.SetTransactionTimeout(5000);
            }
        }
        let cache = unsafe { auto.CreateCacheRequest() }?;
        unsafe {
            for p in PROPS {
                cache.AddProperty(p)?;
            }
            cache.SetTreeScope(TreeScope_Subtree)?;
            cache.SetTreeFilter(&auto.ControlViewCondition()?)?;
        }
        Ok(Uia { auto, cache })
    }

    /// `ax`: the main window's tree; replaces this app's element indices.
    pub fn dump(&self, app: &ResolvedApp) -> Result<String, OpError> {
        let hwnd = app.hwnd.ok_or_else(|| OpError::NotFound(format!("no window for {}", app.image)))?;
        let root = unsafe { self.auto.ElementFromHandle(hwnd)?.BuildUpdatedCache(&self.cache) }?;
        let mut w = Walk { lines: vec![axfmt::header(&geom::title(hwnd), &app.image)], elements: Vec::new(), cut: 0 };
        w.visit(&root, 0);
        if w.cut > 0 {
            w.lines.push(axfmt::cut_note(w.cut));
        }
        lock(&shared().store).insert(app.pid, w.elements.into_iter().map(Elem).collect());
        Ok(w.lines.join("\n"))
    }

    pub fn element(&self, pid: u32, index: i64) -> Result<IUIAutomationElement, OpError> {
        let store = lock(&shared().store);
        let list = store.get(&pid).ok_or_else(|| OpError::NotFound("no ax of this app yet".into()))?;
        usize::try_from(index)
            .ok()
            .and_then(|i| list.get(i))
            .map(|e| e.0.clone())
            .ok_or_else(|| OpError::NotFound(format!("element {index} not in the last ax")))
    }

    /// First element of the last `ax` whose AutomationId equals `id`, else whose name contains `text`.
    pub fn find(&self, pid: u32, id: Option<&str>, text: Option<&str>) -> Result<IUIAutomationElement, OpError> {
        let list: Vec<IUIAutomationElement> = lock(&shared().store)
            .get(&pid)
            .ok_or_else(|| OpError::NotFound("no ax of this app yet".into()))?
            .iter()
            .map(|e| e.0.clone())
            .collect();
        let by_id = id.and_then(|id| list.iter().find(|e| unsafe { e.CachedAutomationId() }.is_ok_and(|b| b.to_string() == id)));
        let by_text = || {
            let t = text?.to_lowercase();
            list.iter().find(|e| unsafe { e.CachedName() }.is_ok_and(|b| b.to_string().to_lowercase().contains(&t)))
        };
        by_id.or_else(by_text).cloned().ok_or_else(|| OpError::NotFound("no element matches want".into()))
    }

    /// Drops the indices of apps that quit.
    pub fn prune(alive: impl Fn(u32) -> bool) {
        lock(&shared().store).retain(|pid, _| alive(*pid));
    }
}

/// Centre of an element, live, in virtual-screen physical pixels, with its label.
pub fn centre(el: &IUIAutomationElement) -> Result<(f64, f64, String), OpError> {
    let r = unsafe { el.CurrentBoundingRectangle() }?;
    if r.right <= r.left || r.bottom <= r.top {
        return Err(OpError::NotFound("element has no size on screen".into()));
    }
    let label = unsafe { el.CurrentName() }.map(|b| b.to_string()).unwrap_or_default();
    Ok(((r.left + r.right) as f64 / 2.0, (r.top + r.bottom) as f64 / 2.0, label))
}

fn forbidden_draw_role(id: i32) -> Option<&'static str> {
    Some(match id {
        x if x == UIA_ButtonControlTypeId.0 => "button",
        x if x == UIA_CheckBoxControlTypeId.0 => "check box",
        x if x == UIA_ComboBoxControlTypeId.0 => "combo box",
        x if x == UIA_DataItemControlTypeId.0 => "data item",
        x if x == UIA_HeaderControlTypeId.0 => "header",
        x if x == UIA_HeaderItemControlTypeId.0 => "header item",
        x if x == UIA_HyperlinkControlTypeId.0 => "hyperlink",
        x if x == UIA_ListItemControlTypeId.0 => "list item",
        x if x == UIA_MenuBarControlTypeId.0 => "menu bar",
        x if x == UIA_MenuItemControlTypeId.0 => "menu item",
        x if x == UIA_RadioButtonControlTypeId.0 => "radio button",
        x if x == UIA_ScrollBarControlTypeId.0 => "scroll bar",
        x if x == UIA_SliderControlTypeId.0 => "slider",
        x if x == UIA_TabItemControlTypeId.0 => "tab item",
        x if x == UIA_TitleBarControlTypeId.0 => "title bar",
        x if x == UIA_ToolBarControlTypeId.0 => "tool bar",
        x if x == UIA_TreeItemControlTypeId.0 => "tree item",
        _ => return None,
    })
}

impl Uia {
    /// Refuses draw samples that land on an interactive control (or a text area that already has
    /// text). A missing UIA hit is allowed: window ownership was checked separately.
    pub fn check_draw_point(&self, x: i32, y: i32) -> Result<(), OpError> {
        use windows::Win32::Foundation::POINT;
        let Ok(mut el) = (unsafe { self.auto.ElementFromPoint(POINT { x, y }) }) else { return Ok(()) };
        let walker = unsafe { self.auto.ControlViewWalker() }.ok();
        for _ in 0..16 {
            let ctype = unsafe { el.CurrentControlType() }.map(|c| c.0).unwrap_or(0);
            let name = unsafe { el.CurrentName() }.map(|s| s.to_string()).unwrap_or_default();
            if let Some(role) = forbidden_draw_role(ctype) {
                let label = if name.trim().is_empty() { String::new() } else { format!(" ({name})") };
                return Err(OpError::Failed(format!("point [{x}, {y}] is on {role}{label}, not on the canvas")));
            }
            if ctype == UIA_EditControlTypeId.0 || ctype == UIA_DocumentControlTypeId.0 || ctype == UIA_TextControlTypeId.0 {
                let chars = unsafe { el.GetCurrentPatternAs::<IUIAutomationValuePattern>(UIA_ValuePatternId) }
                    .ok()
                    .and_then(|p| unsafe { p.CurrentValue() }.ok())
                    .map(|s| s.to_string().chars().filter(|c| !c.is_whitespace() && *c != '\u{fffc}').count())
                    .unwrap_or(0);
                if chars > 0 {
                    return Err(OpError::Failed(format!(
                        "point [{x}, {y}] is on a text area with {chars} character(s), not on a drawing canvas"
                    )));
                }
            }
            let Some(w) = walker.as_ref() else { break };
            let Ok(parent) = (unsafe { w.GetParentElement(&el) }) else { break };
            el = parent;
        }
        Ok(())
    }
}
