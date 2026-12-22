#[derive(Clone, Debug)]
pub struct Rng(u64);

impl Rng {
    pub fn new(seed: u64) -> Rng {
        Rng(seed ^ 0x9E37_79B9_7F4A_7C15)
    }

    pub fn from_state(state: u64) -> Rng {
        Rng(state)
    }

    pub fn state(&self) -> u64 {
        self.0
    }

    pub fn next_u64(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^ (z >> 31)
    }

    pub fn below(&mut self, n: usize) -> usize {
        (self.next_u64() % n as u64) as usize
    }

    pub fn unit(&mut self) -> f64 {
        (self.next_u64() >> 11) as f64 / (1u64 << 53) as f64
    }

    pub fn shuffle<T>(&mut self, v: &mut [T]) {
        for i in (1..v.len()).rev() {
            let j = self.below(i + 1);
            v.swap(i, j);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn deterministic_and_bounded() {
        let mut r1 = Rng::new(42);
        let mut r2 = Rng::new(42);
        for _ in 0..20 {
            assert_eq!(r1.next_u64(), r2.next_u64());
        }
        for _ in 0..20 {
            assert!(r1.below(7) < 7);
            let u = r1.unit();
            assert!((0.0..1.0).contains(&u));
        }
    }

    #[test]
    fn state_round_trip_continues_sequence() {
        let mut original = Rng::new(7);
        original.next_u64();
        let mut restored = Rng::from_state(original.state());
        for _ in 0..5 {
            assert_eq!(restored.next_u64(), original.next_u64());
        }
    }

    #[test]
    fn shuffle_preserves_elements() {
        let mut empty: [i32; 0] = [];
        Rng::new(1).shuffle(&mut empty);
        let mut single = [9];
        Rng::new(1).shuffle(&mut single);
        assert_eq!(single, [9]);
        let mut arr = [1, 2, 3, 4, 5, 6];
        Rng::new(99).shuffle(&mut arr);
        arr.sort();
        assert_eq!(arr, [1, 2, 3, 4, 5, 6]);
    }
}
