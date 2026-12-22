use std::cmp::Ordering;
use std::fmt;
use std::ops::{Add, Div, Mul, Neg, Sub};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub struct Q {
    n: i128,
    d: i128,
}

pub fn gcd(mut a: i128, mut b: i128) -> i128 {
    while b != 0 {
        (a, b) = (b, a % b);
    }
    a.abs()
}

impl Q {
    pub const ZERO: Q = Q { n: 0, d: 1 };

    pub fn new(n: i128, d: i128) -> Q {
        assert!(d != 0, "denominator must not be zero");
        let g = gcd(n, d) * d.signum();
        Q { n: n / g, d: d / g }
    }

    pub fn int(v: i64) -> Q {
        Q { n: v as i128, d: 1 }
    }

    pub fn is_zero(&self) -> bool {
        self.n == 0
    }

    pub fn to_f64(&self) -> f64 {
        self.n as f64 / self.d as f64
    }

    pub fn mid(a: Q, b: Q) -> Q {
        (a + b) / Q::int(2)
    }
}

fn mul(a: i128, b: i128) -> i128 {
    a.checked_mul(b).expect("rational overflow (mul)")
}

fn add(a: i128, b: i128) -> i128 {
    a.checked_add(b).expect("rational overflow (add)")
}

impl Add for Q {
    type Output = Q;
    fn add(self, o: Q) -> Q {
        let g = gcd(self.d, o.d);
        let n = add(mul(self.n, o.d / g), mul(o.n, self.d / g));
        Q::new(n, mul(self.d / g, o.d))
    }
}

impl Sub for Q {
    type Output = Q;
    fn sub(self, o: Q) -> Q {
        self + (-o)
    }
}

impl Neg for Q {
    type Output = Q;
    fn neg(self) -> Q {
        Q {
            n: -self.n,
            d: self.d,
        }
    }
}

impl Mul for Q {
    type Output = Q;
    fn mul(self, o: Q) -> Q {
        let g1 = gcd(self.n, o.d);
        let g2 = gcd(o.n, self.d);
        Q::new(mul(self.n / g1, o.n / g2), mul(self.d / g2, o.d / g1))
    }
}

impl Div for Q {
    type Output = Q;
    fn div(self, o: Q) -> Q {
        assert!(o.n != 0, "division by zero");
        self * Q::new(o.d, o.n)
    }
}

impl Ord for Q {
    fn cmp(&self, o: &Q) -> Ordering {
        mul(self.n, o.d).cmp(&mul(o.n, self.d))
    }
}

impl PartialOrd for Q {
    fn partial_cmp(&self, o: &Q) -> Option<Ordering> {
        Some(self.cmp(o))
    }
}

impl fmt::Display for Q {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        if self.d == 1 {
            write!(f, "{}", self.n)
        } else {
            write!(f, "{}/{}", self.n, self.d)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn arithmetic() {
        let a = Q::new(1, 3);
        let b = Q::new(1, 6);
        assert_eq!(a + b, Q::new(1, 2));
        assert_eq!(a - b, Q::new(1, 6));
        assert_eq!(a * b, Q::new(1, 18));
        assert_eq!(a / b, Q::int(2));
        assert_eq!(Q::new(2, -4), Q::new(-1, 2));
        assert!(Q::new(1, 3) < Q::new(1, 2));
        assert_eq!(Q::new(-3, 6).to_string(), "-1/2");
        assert_eq!(Q::int(5).to_string(), "5");
        assert_eq!(Q::new(0, -7), Q::ZERO);
        assert!(Q::ZERO.is_zero());
        assert!(!Q::int(1).is_zero());
        assert_eq!(Q::mid(Q::int(1), Q::int(2)), Q::new(3, 2));
        assert_eq!(Q::new(1, 4).to_f64(), 0.25);
    }

    #[test]
    #[should_panic(expected = "denominator must not be zero")]
    fn zero_denominator_panics() {
        let _ = Q::new(1, 0);
    }

    #[test]
    #[should_panic(expected = "division by zero")]
    fn division_by_zero_panics() {
        let _ = Q::int(1) / Q::ZERO;
    }
}
