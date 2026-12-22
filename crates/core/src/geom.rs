use crate::rational::{gcd, Q};

pub const HALF: i64 = 10;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct Pt {
    pub x: Q,
    pub y: Q,
}

impl Pt {
    pub fn new(x: Q, y: Q) -> Pt {
        Pt { x, y }
    }

    pub fn int(x: i64, y: i64) -> Pt {
        Pt::new(Q::int(x), Q::int(y))
    }

    pub fn mid(a: &Pt, b: &Pt) -> Pt {
        Pt::new(Q::mid(a.x, b.x), Q::mid(a.y, b.y))
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct Line {
    pub a: i64,
    pub b: i64,
    pub c: i64,
}

impl Line {
    pub fn new(a: i64, b: i64, c: i64) -> Option<Line> {
        if a == 0 && b == 0 {
            return None;
        }
        let size = gcd(gcd(a.into(), b.into()), c.into()) as i64;
        let g = if a < 0 || (a == 0 && b < 0) {
            -size
        } else {
            size
        };
        Some(Line {
            a: a / g,
            b: b / g,
            c: c / g,
        })
    }

    pub fn intersect(&self, o: &Line) -> Option<Pt> {
        let cross = |p: i64, q: i64, r: i64, s: i64| p as i128 * s as i128 - r as i128 * q as i128;
        let det = cross(self.a, self.b, o.a, o.b);
        (det != 0).then(|| {
            Pt::new(
                Q::new(cross(self.c, self.b, o.c, o.b), det),
                Q::new(cross(self.a, self.c, o.a, o.c), det),
            )
        })
    }

    fn anchor(&self) -> Pt {
        let at = |k: i64| Q::new(self.c.into(), k.into());
        if self.b != 0 {
            Pt::new(Q::ZERO, at(self.b))
        } else {
            Pt::new(at(self.a), Q::ZERO)
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Seg {
    pub line: Line,
    pub p: Pt,
    pub q: Pt,
}

impl Seg {
    pub fn clip(line: Line) -> Option<Seg> {
        let (lo, hi) = (Q::int(-HALF), Q::int(HALF));
        let (origin, dir) = (line.anchor(), Pt::int(line.b, -line.a));
        let mut span: Option<(Q, Q)> = None;
        for (p, d) in [(origin.x, dir.x), (origin.y, dir.y)] {
            if !d.is_zero() {
                let (s, t) = ((lo - p) / d, (hi - p) / d);
                let (start, end) = span.unwrap_or((s.min(t), s.max(t)));
                span = Some((start.max(s.min(t)), end.min(s.max(t))));
            }
        }
        let (start, end) = span?;
        let at = |t: Q| Pt::new(origin.x + dir.x * t, origin.y + dir.y * t);
        let (a, b) = (at(start), at(end));
        let m = Pt::mid(&a, &b);
        let inside = [m.x, m.y].iter().all(|v| lo < *v && *v < hi);
        (start < end && inside).then(|| Seg {
            line,
            p: a.min(b),
            q: a.max(b),
        })
    }

    pub fn covers(&self, pt: &Pt) -> bool {
        let (low, high) = (self.p.y.min(self.q.y), self.p.y.max(self.q.y));
        self.p.x <= pt.x && pt.x <= self.q.x && low <= pt.y && pt.y <= high
    }

    pub fn intersect(&self, o: &Seg) -> Option<Pt> {
        self.line
            .intersect(&o.line)
            .filter(|pt| self.covers(pt) && o.covers(pt))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalize() {
        assert_eq!(Line::new(-2, 4, 6), Line::new(1, -2, -3));
        assert_eq!(Line::new(0, -3, 6), Some(Line { a: 0, b: 1, c: -2 }));
        assert_eq!(Line::new(0, 0, 1), None);
    }

    #[test]
    fn clip_board() {
        let s = Seg::clip(Line::new(1, -1, 0).unwrap()).unwrap();
        assert_eq!(s.p, Pt::int(-10, -10));
        assert_eq!(s.q, Pt::int(10, 10));
        assert!(Seg::clip(Line::new(0, 1, 10).unwrap()).is_none());
        assert!(Seg::clip(Line::new(1, 1, 20).unwrap()).is_none());
        let s = Seg::clip(Line::new(8, -1, -5).unwrap()).unwrap();
        assert_eq!(s.p, Pt::new(Q::new(-15, 8), Q::int(-10)));
        assert_eq!(s.q, Pt::new(Q::new(5, 8), Q::int(10)));
    }

    #[test]
    fn segment_intersection() {
        let a = Seg::clip(Line::new(1, -1, 0).unwrap()).unwrap();
        let b = Seg::clip(Line::new(1, 1, 3).unwrap()).unwrap();
        assert_eq!(a.intersect(&b), Some(Pt::new(Q::new(3, 2), Q::new(3, 2))));
        let short = Seg {
            line: Line::new(1, 1, 3).unwrap(),
            p: Pt::int(0, 3),
            q: Pt::int(1, 2),
        };
        assert!(a.intersect(&short).is_none());
        let parallel = Seg::clip(Line::new(1, -1, 2).unwrap()).unwrap();
        assert!(a.intersect(&parallel).is_none());
    }

    #[test]
    fn clip_vertical_and_out_of_bounds() {
        let v = Seg::clip(Line::new(1, 0, 0).unwrap()).unwrap();
        assert_eq!(v.p, Pt::int(0, -10));
        assert_eq!(v.q, Pt::int(0, 10));
        assert!(Seg::clip(Line::new(1, 0, 10).unwrap()).is_none());
        assert!(Seg::clip(Line::new(1, 0, 11).unwrap()).is_none());
        assert!(Seg::clip(Line::new(0, 1, -11).unwrap()).is_none());
    }
}
