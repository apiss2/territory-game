use std::time::{Duration, Instant};

use tg_engine::Session;

#[derive(Default)]
struct Stats {
    wins: [u32; 2],
    draws: u32,
    area: [f64; 2],
    total: Duration,
    longest: Duration,
    moves: u32,
}

impl Stats {
    fn play_game(&mut self, seed: u64, levels: [u8; 2]) {
        let mut s = Session::new(1000 + seed, (seed % 2) as u8);
        while !s.game.is_over() {
            let started = Instant::now();
            s.cpu(levels[s.game.current() as usize]).expect("cpu move");
            let elapsed = started.elapsed();
            self.total += elapsed;
            self.longest = self.longest.max(elapsed);
            self.moves += 1;
        }
        let scores = [s.game.score(0), s.game.score(1)];
        for player in [0, 1] {
            self.area[player] += scores[player].to_f64();
            self.wins[player] += u32::from(scores[player] > scores[1 - player]);
        }
        self.draws += u32::from(scores[0] == scores[1]);
    }
}

fn selfplay(games: u64, a: u8, b: u8) {
    let mut stats = Stats::default();
    for seed in 0..games {
        stats.play_game(seed, [a, b]);
    }
    let [wins_a, wins_b] = stats.wins;
    let [area_a, area_b] = stats.area.map(|sum| sum / games as f64);
    let average = stats.total.as_secs_f64() * 1000.0 / stats.moves.max(1) as f64;
    println!(
        "A(level {a}) wins {wins_a} / B(level {b}) wins {wins_b} / draws {}  avg area A {area_a:.2} B {area_b:.2}  move time avg {average:.1}ms max {}ms",
        stats.draws,
        stats.longest.as_millis()
    );
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    if args.get(1).map(String::as_str) != Some("selfplay") {
        eprintln!("usage: tg selfplay <games> <levelA> <levelB>");
        return;
    }
    let n = |k: usize, default: u64| args.get(k).and_then(|s| s.parse().ok()).unwrap_or(default);
    selfplay(n(2, 20), n(3, 1) as u8, n(4, 0) as u8);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stats_accumulate_over_games() {
        let mut stats = Stats::default();
        for seed in 0..3 {
            stats.play_game(seed, [0, 0]);
        }
        assert_eq!(stats.wins[0] + stats.wins[1] + stats.draws, 3);
        assert!(stats.moves > 0 && stats.moves <= 48);
        assert!(stats.area.iter().all(|a| (0.0..=1200.0).contains(a)));
        assert!(stats.longest <= stats.total);
    }
}
