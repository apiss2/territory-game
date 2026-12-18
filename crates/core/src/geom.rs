use crate::rational::Q;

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
        Pt {
            x: Q::int(x),
            y: Q::int(y),
        }
    }

    pub fn mid(a: &Pt, b: &Pt) -> Pt {
        Pt {
            x: Q::mid(a.x, b.x),
            y: Q::mid(a.y, b.y),
        }
    }
}

fn gcd_i64(mut a: i64, mut b: i64) -> i64 {
    a = a.abs();
    b = b.abs();
    while b != 0 {
        let t = a % b;
        a = b;
        b = t;
    }
    a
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
        let g = gcd_i64(gcd_i64(a, b), c).max(1);
        let (mut a, mut b, mut c) = (a / g, b / g, c / g);
        if a < 0 || (a == 0 && b < 0) {
            a = -a;
            b = -b;
            c = -c;
        }
        Some(Line { a, b, c })
    }

    pub fn contains(&self, p: &Pt) -> bool {
        Q::int(self.a) * p.x + Q::int(self.b) * p.y == Q::int(self.c)
    }

    pub fn intersect(&self, o: &Line) -> Option<Pt> {
        let det = self.a as i128 * o.b as i128 - o.a as i128 * self.b as i128;
        if det == 0 {
            return None;
        }
        let x = self.c as i128 * o.b as i128 - o.c as i128 * self.b as i128;
        let y = self.a as i128 * o.c as i128 - o.a as i128 * self.c as i128;
        Some(Pt {
            x: Q::new(x, det),
            y: Q::new(y, det),
        })
    }

    fn anchor(&self) -> Pt {
        if self.b != 0 {
            Pt {
                x: Q::ZERO,
                y: Q::new(self.c as i128, self.b as i128),
            }
        } else {
            Pt {
                x: Q::new(self.c as i128, self.a as i128),
                y: Q::ZERO,
            }
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Rect {
    pub x0: i64,
    pub x1: i64,
    pub y0: i64,
    pub y1: i64,
}

pub const BOARD: Rect = Rect {
    x0: -HALF,
    x1: HALF,
    y0: -HALF,
    y1: HALF,
};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Seg {
    pub line: Line,
    pub p: Pt,
    pub q: Pt,
}

fn clip_axis(p: Q, d: Q, lo: i64, hi: i64, tmin: &mut Option<Q>, tmax: &mut Option<Q>) -> bool {
    if d.is_zero() {
        return p >= Q::int(lo) && p <= Q::int(hi);
    }
    let t1 = (Q::int(lo) - p) / d;
    let t2 = (Q::int(hi) - p) / d;
    let (a, b) = if t1 < t2 { (t1, t2) } else { (t2, t1) };
    *tmin = Some(match *tmin {
        Some(t) if t > a => t,
        _ => a,
    });
    *tmax = Some(match *tmax {
        Some(t) if t < b => t,
        _ => b,
    });
    true
}

impl Seg {
    pub fn clip(line: Line, r: Rect) -> Option<Seg> {
        let p0 = line.anchor();
        let dx = Q::int(line.b);
        let dy = Q::int(-line.a);
        let mut tmin: Option<Q> = None;
        let mut tmax: Option<Q> = None;
        if !clip_axis(p0.x, dx, r.x0, r.x1, &mut tmin, &mut tmax)
            || !clip_axis(p0.y, dy, r.y0, r.y1, &mut tmin, &mut tmax)
        {
            return None;
        }
        let (tmin, tmax) = (tmin?, tmax?);
        if tmin >= tmax {
            return None;
        }
        let a = Pt {
            x: p0.x + dx * tmin,
            y: p0.y + dy * tmin,
        };
        let b = Pt {
            x: p0.x + dx * tmax,
            y: p0.y + dy * tmax,
        };
        let m = Pt::mid(&a, &b);
        let inside =
            Q::int(r.x0) < m.x && m.x < Q::int(r.x1) && Q::int(r.y0) < m.y && m.y < Q::int(r.y1);
        if !inside {
            return None;
        }
        let (p, q) = if a < b { (a, b) } else { (b, a) };
        Some(Seg { line, p, q })
    }

    pub fn covers(&self, pt: &Pt) -> bool {
        let (ylo, yhi) = if self.p.y < self.q.y {
            (self.p.y, self.q.y)
        } else {
            (self.q.y, self.p.y)
        };
        self.p.x <= pt.x && pt.x <= self.q.x && ylo <= pt.y && pt.y <= yhi
    }

    pub fn intersect(&self, o: &Seg) -> Option<Pt> {
        let pt = self.line.intersect(&o.line)?;
        if self.covers(&pt) && o.covers(&pt) {
            Some(pt)
        } else {
            None
        }
    }

    pub fn mid(&self) -> Pt {
        Pt::mid(&self.p, &self.q)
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
        let s = Seg::clip(Line::new(1, -1, 0).unwrap(), BOARD).unwrap();
        assert_eq!(s.p, Pt::int(-10, -10));
        assert_eq!(s.q, Pt::int(10, 10));
        assert!(Seg::clip(Line::new(0, 1, 10).unwrap(), BOARD).is_none());
        assert!(Seg::clip(Line::new(1, 1, 20).unwrap(), BOARD).is_none());
        let s = Seg::clip(Line::new(8, -1, -5).unwrap(), BOARD).unwrap();
        assert_eq!(s.p, Pt::new(Q::new(-15, 8), Q::int(-10)));
        assert_eq!(s.q, Pt::new(Q::new(5, 8), Q::int(10)));
    }

    #[test]
    fn segment_intersection() {
        let a = Seg::clip(Line::new(1, -1, 0).unwrap(), BOARD).unwrap();
        let b = Seg::clip(Line::new(1, 1, 3).unwrap(), BOARD).unwrap();
        assert_eq!(a.intersect(&b), Some(Pt::new(Q::new(3, 2), Q::new(3, 2))));
        let short = Seg {
            line: Line::new(1, 1, 3).unwrap(),
            p: Pt::int(0, 3),
            q: Pt::int(1, 2),
        };
        assert!(a.intersect(&short).is_none());
        let parallel = Seg::clip(Line::new(1, -1, 2).unwrap(), BOARD).unwrap();
        assert!(a.intersect(&parallel).is_none());
        assert_eq!(a.mid(), Pt::int(0, 0));
    }

    #[test]
    fn clip_vertical_and_out_of_bounds() {
        let v = Seg::clip(Line::new(1, 0, 0).unwrap(), BOARD).unwrap();
        assert_eq!(v.p, Pt::int(0, -10));
        assert_eq!(v.q, Pt::int(0, 10));
        assert!(Seg::clip(Line::new(1, 0, 10).unwrap(), BOARD).is_none());
        assert!(Seg::clip(Line::new(1, 0, 11).unwrap(), BOARD).is_none());
        assert!(Seg::clip(Line::new(0, 1, -11).unwrap(), BOARD).is_none());
    }
}
