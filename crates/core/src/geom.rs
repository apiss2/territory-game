//! 直線・線分・矩形クリップ。すべて厳密な有理数で計算する。

use crate::rational::Q;

/// 盤面の半幅（盤面は [-10, 10] x [-10, 10]）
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
        Pt { x: Q::int(x), y: Q::int(y) }
    }

    pub fn mid(a: &Pt, b: &Pt) -> Pt {
        Pt { x: Q::mid(a.x, b.x), y: Q::mid(a.y, b.y) }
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

/// 正規化された直線 `a x + b y = c`。
/// gcd(|a|,|b|,|c|) = 1 で、(a, b) の最初の非ゼロ成分が正になるようにそろえるので、
/// 幾何的に同じ直線は同じ値になる。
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
        Some(Pt { x: Q::new(x, det), y: Q::new(y, det) })
    }

    /// 直線上の1点
    fn anchor(&self) -> Pt {
        if self.b != 0 {
            Pt { x: Q::ZERO, y: Q::new(self.c as i128, self.b as i128) }
        } else {
            Pt { x: Q::new(self.c as i128, self.a as i128), y: Q::ZERO }
        }
    }
}

/// 整数座標の閉矩形
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Rect {
    pub x0: i64,
    pub x1: i64,
    pub y0: i64,
    pub y1: i64,
}

pub const BOARD: Rect = Rect { x0: -HALF, x1: HALF, y0: -HALF, y1: HALF };

/// 象限 0..4（数学の第1〜第4象限に対応）の矩形
pub fn quadrant_rect(q: u8) -> Rect {
    match q {
        0 => Rect { x0: 0, x1: HALF, y0: 0, y1: HALF },
        1 => Rect { x0: -HALF, x1: 0, y0: 0, y1: HALF },
        2 => Rect { x0: -HALF, x1: 0, y0: -HALF, y1: 0 },
        3 => Rect { x0: 0, x1: HALF, y0: -HALF, y1: 0 },
        _ => panic!("invalid quadrant {q}"),
    }
}

/// 直線上の線分。端点は辞書順で p < q。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Seg {
    pub line: Line,
    pub p: Pt,
    pub q: Pt,
}

impl Seg {
    /// 直線を矩形でクリップする。長さが正で、中点が矩形の内部（境界を除く）に
    /// あるときだけ Some を返す。つまり辺の上に乗る直線や角をかすめるだけの直線は None。
    pub fn clip(line: Line, r: Rect) -> Option<Seg> {
        let p0 = line.anchor();
        // 方向ベクトル (b, -a)
        let dx = Q::int(line.b);
        let dy = Q::int(-line.a);
        let mut tmin: Option<Q> = None;
        let mut tmax: Option<Q> = None;
        for (p, d, lo, hi) in [(p0.x, dx, r.x0, r.x1), (p0.y, dy, r.y0, r.y1)] {
            if d.is_zero() {
                if p < Q::int(lo) || p > Q::int(hi) {
                    return None;
                }
                continue;
            }
            let t1 = (Q::int(lo) - p) / d;
            let t2 = (Q::int(hi) - p) / d;
            let (a, b) = if t1 < t2 { (t1, t2) } else { (t2, t1) };
            tmin = Some(match tmin {
                Some(t) if t > a => t,
                _ => a,
            });
            tmax = Some(match tmax {
                Some(t) if t < b => t,
                _ => b,
            });
        }
        let (tmin, tmax) = (tmin?, tmax?);
        if tmin >= tmax {
            return None;
        }
        let a = Pt { x: p0.x + dx * tmin, y: p0.y + dy * tmin };
        let b = Pt { x: p0.x + dx * tmax, y: p0.y + dy * tmax };
        let m = Pt::mid(&a, &b);
        let inside = Q::int(r.x0) < m.x && m.x < Q::int(r.x1) && Q::int(r.y0) < m.y && m.y < Q::int(r.y1);
        if !inside {
            return None;
        }
        let (p, q) = if a < b { (a, b) } else { (b, a) };
        Some(Seg { line, p, q })
    }

    /// 直線上にある点が線分の範囲（端点を含む）に入るか
    pub fn covers(&self, pt: &Pt) -> bool {
        let (ylo, yhi) = if self.p.y < self.q.y { (self.p.y, self.q.y) } else { (self.q.y, self.p.y) };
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

    /// 盤面の4辺
    pub fn board_edges() -> [Seg; 4] {
        let h = HALF;
        let mk = |a, b, c, p: Pt, q: Pt| Seg { line: Line::new(a, b, c).unwrap(), p, q };
        [
            mk(0, 1, -h, Pt::int(-h, -h), Pt::int(h, -h)),
            mk(0, 1, h, Pt::int(-h, h), Pt::int(h, h)),
            mk(1, 0, -h, Pt::int(-h, -h), Pt::int(-h, h)),
            mk(1, 0, h, Pt::int(h, -h), Pt::int(h, h)),
        ]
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
        // y = x
        let s = Seg::clip(Line::new(1, -1, 0).unwrap(), BOARD).unwrap();
        assert_eq!(s.p, Pt::int(-10, -10));
        assert_eq!(s.q, Pt::int(10, 10));
        // y = 10 は辺に乗るので不可
        assert!(Seg::clip(Line::new(0, 1, 10).unwrap(), BOARD).is_none());
        // x + y = 20 は角 (10,10) をかすめるだけなので不可
        assert!(Seg::clip(Line::new(1, 1, 20).unwrap(), BOARD).is_none());
        // y = 8x + 5 → x ∈ [-15/8, 5/8]
        let s = Seg::clip(Line::new(8, -1, -5).unwrap(), BOARD).unwrap();
        assert_eq!(s.p, Pt::new(Q::new(-15, 8), Q::int(-10)));
        assert_eq!(s.q, Pt::new(Q::new(5, 8), Q::int(10)));
    }

    #[test]
    fn clip_quadrant() {
        // y = -x + 3 を第1象限で切ると (0,3)-(3,0)
        let s = Seg::clip(Line::new(1, 1, 3).unwrap(), quadrant_rect(0)).unwrap();
        assert_eq!(s.p, Pt::int(0, 3));
        assert_eq!(s.q, Pt::int(3, 0));
        // 第3象限は通らない
        assert!(Seg::clip(Line::new(1, 1, 3).unwrap(), quadrant_rect(2)).is_none());
        // y = 0 は象限の境界なので不可
        assert!(Seg::clip(Line::new(0, 1, 0).unwrap(), quadrant_rect(0)).is_none());
    }

    #[test]
    fn segment_intersection() {
        let a = Seg::clip(Line::new(1, -1, 0).unwrap(), BOARD).unwrap();
        let b = Seg::clip(Line::new(1, 1, 3).unwrap(), quadrant_rect(0)).unwrap();
        assert_eq!(a.intersect(&b), Some(Pt::new(Q::new(3, 2), Q::new(3, 2))));
        let c = Seg::clip(Line::new(1, 1, -3).unwrap(), quadrant_rect(0));
        assert!(c.is_none());
        let d = Seg::clip(Line::new(1, 1, -15).unwrap(), BOARD).unwrap();
        assert!(b.intersect(&d).is_none());
    }
}
