//! 依存なしの最小限の JSON 書き出し

use std::fmt::Write;

pub fn esc(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 2);
    out.push('"');
    for ch in s.chars() {
        match ch {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => {
                let _ = write!(out, "\\u{:04x}", c as u32);
            }
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

/// f64 を JSON の数値として書く（小数点以下6桁に丸めて末尾の0を削る）
pub fn num(v: f64) -> String {
    if !v.is_finite() {
        return "null".into();
    }
    let s = format!("{:.6}", v);
    let s = s.trim_end_matches('0').trim_end_matches('.');
    if s == "-0" {
        "0".into()
    } else {
        s.to_string()
    }
}

/// オブジェクトを組み立てるヘルパー
pub struct Obj(String, bool);

impl Obj {
    pub fn new() -> Obj {
        Obj(String::from("{"), false)
    }
    pub fn raw(mut self, key: &str, value: impl AsRef<str>) -> Obj {
        if self.1 {
            self.0.push(',');
        }
        self.0.push_str(&esc(key));
        self.0.push(':');
        self.0.push_str(value.as_ref());
        self.1 = true;
        self
    }
    pub fn str(self, key: &str, value: &str) -> Obj {
        let v = esc(value);
        self.raw(key, v)
    }
    pub fn int(self, key: &str, value: i64) -> Obj {
        self.raw(key, value.to_string())
    }
    pub fn num(self, key: &str, value: f64) -> Obj {
        self.raw(key, num(value))
    }
    pub fn bool(self, key: &str, value: bool) -> Obj {
        self.raw(key, if value { "true" } else { "false" })
    }
    pub fn end(mut self) -> String {
        self.0.push('}');
        self.0
    }
}

impl Default for Obj {
    fn default() -> Self {
        Obj::new()
    }
}

pub fn arr<I: IntoIterator<Item = String>>(items: I) -> String {
    let mut s = String::from("[");
    for (k, it) in items.into_iter().enumerate() {
        if k > 0 {
            s.push(',');
        }
        s.push_str(&it);
    }
    s.push(']');
    s
}
