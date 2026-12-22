#[derive(Default)]
pub struct Obj(String);

impl Obj {
    pub fn raw(mut self, key: &str, value: impl AsRef<str>) -> Obj {
        if !self.0.is_empty() {
            self.0.push(',');
        }
        self.0 += &format!("{}:{}", esc(key), value.as_ref());
        self
    }

    pub fn str(self, key: &str, value: &str) -> Obj {
        self.raw(key, esc(value))
    }

    pub fn int(self, key: &str, value: impl Into<i64>) -> Obj {
        self.raw(key, value.into().to_string())
    }

    pub fn num(self, key: &str, value: f64) -> Obj {
        self.raw(key, num(value))
    }

    pub fn end(self) -> String {
        format!("{{{}}}", self.0)
    }
}

pub fn esc(s: &str) -> String {
    let mut out = String::from("\"");
    for ch in s.chars() {
        match ch {
            '"' | '\\' => out.extend(['\\', ch]),
            c if c < ' ' => out += &format!("\\u{:04x}", c as u32),
            c => out.push(c),
        }
    }
    out + "\""
}

pub fn num(v: f64) -> String {
    if !v.is_finite() {
        return "null".into();
    }
    let s = format!("{v:.6}");
    match s.trim_end_matches('0').trim_end_matches('.') {
        "-0" => "0".into(),
        trimmed => trimmed.into(),
    }
}

pub fn arr(items: impl IntoIterator<Item = String>) -> String {
    format!("[{}]", items.into_iter().collect::<Vec<_>>().join(","))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn escape_and_number_formatting() {
        assert_eq!(
            esc("a\"b\\c\n\r\t\x01"),
            "\"a\\\"b\\\\c\\u000a\\u000d\\u0009\\u0001\""
        );
        assert_eq!(num(f64::NAN), "null");
        assert_eq!(num(f64::INFINITY), "null");
        assert_eq!(num(-0.0), "0");
        assert_eq!(num(3.5), "3.5");
        assert_eq!(num(2.0), "2");
        let s = Obj::default()
            .str("a", "x")
            .int("b", -3i64)
            .num("c", 1.25)
            .raw("d", "true")
            .end();
        assert_eq!(s, r#"{"a":"x","b":-3,"c":1.25,"d":true}"#);
        assert_eq!(arr(["1".to_string(), "2".to_string()]), "[1,2]");
    }
}
