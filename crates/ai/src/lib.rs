use tg_core::{Game, LegalMove, Move, Rng, Seg};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Level {
    Weak,
    Normal,
    Strong,
}

impl Level {
    pub const ALL: [Level; 3] = [Level::Weak, Level::Normal, Level::Strong];
}

struct Params {
    greedy_rate: f64,
    jitter: f64,
    own_crossing: f64,
    opp_crossing: f64,
    max_crossings: usize,
    candidates: usize,
    samples: usize,
    next_gain: f64,
    opp_gain: f64,
    structure: f64,
}

const PARAMS: Params = Params {
    greedy_rate: 0.35,
    jitter: 0.01,
    own_crossing: 0.15,
    opp_crossing: 0.03,
    max_crossings: 4,
    candidates: 6,
    samples: 3,
    next_gain: 0.5,
    opp_gain: 0.8,
    structure: 0.5,
};

type Scored = (f64, Move);

fn best(scored: impl Iterator<Item = Scored>) -> Option<Scored> {
    scored.reduce(|best, next| if next.0 > best.0 { next } else { best })
}

fn gain(game: &Game, seg: &Seg) -> f64 {
    game.gain_with(game.current(), seg).to_f64()
}

fn best_gain(game: &Game) -> Option<Scored> {
    best(
        game.legal_lines()
            .iter()
            .map(|m| (gain(game, &m.seg), m.mv)),
    )
}

fn quick_score(game: &Game, seg: &Seg, rng: &mut Rng) -> f64 {
    let crossed = |own: bool| {
        let lines = game.placed.iter();
        let hits =
            lines.filter(|p| (p.owner == game.current()) == own && p.seg.intersect(seg).is_some());
        hits.count().min(PARAMS.max_crossings) as f64
    };
    gain(game, seg)
        + PARAMS.own_crossing * crossed(true)
        + PARAMS.opp_crossing * crossed(false)
        + rng.unit() * PARAMS.jitter
}

pub fn choose(game: &Game, level: Level, rng: &mut Rng) -> Option<Move> {
    match level {
        Level::Weak => choose_weak(game, rng),
        Level::Normal => {
            let lines = game.legal_lines();
            best(lines.iter().map(|m| (quick_score(game, &m.seg, rng), m.mv))).map(|(_, mv)| mv)
        }
        Level::Strong => choose_strong(game, rng),
    }
}

fn choose_weak(game: &Game, rng: &mut Rng) -> Option<Move> {
    let moves = game.legal_moves();
    if moves.is_empty() {
        return None;
    }
    let greedy = (rng.unit() < PARAMS.greedy_rate)
        .then(|| best_gain(game))
        .flatten();
    match greedy {
        Some((gain, mv)) if gain > 0.0 => Some(mv),
        _ => Some(moves[rng.below(moves.len())].mv),
    }
}

fn evaluate_sample(game: &Game, m: &LegalMove, rng: &mut Rng) -> f64 {
    let me = game.current();
    let mut world = game.determinize(me, rng);
    let mut value = world.play(&m.mv).expect("candidate must be legal").to_f64();
    if world.current() != me {
        if let Some((gain, reply)) = best_gain(&world) {
            value -= PARAMS.opp_gain * gain;
            world.play(&reply).expect("legal");
        }
    }
    if world.current() == me {
        value += best_gain(&world).map_or(0.0, |(gain, _)| PARAMS.next_gain * gain);
    }
    value
}

fn choose_strong(game: &Game, rng: &mut Rng) -> Option<Move> {
    let lines = game.legal_lines().into_iter();
    let mut candidates: Vec<(f64, LegalMove)> =
        lines.map(|m| (quick_score(game, &m.seg, rng), m)).collect();
    candidates.sort_by(|a, b| b.0.total_cmp(&a.0));
    candidates.truncate(PARAMS.candidates);
    let evaluated = candidates.iter().map(|(quick, m)| {
        let total = (0..PARAMS.samples).fold(0.0, |sum, _| sum + evaluate_sample(game, m, rng));
        let structure = quick - gain(game, &m.seg);
        (
            total / PARAMS.samples as f64 + PARAMS.structure * structure,
            m.mv,
        )
    });
    best(evaluated).map(|(_, mv)| mv)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tg_core::Rules;

    #[test]
    fn every_level_finishes_a_game() {
        for level in Level::ALL {
            let mut g = Game::new(7, 0, Rules::default());
            let mut rng = Rng::new(1);
            while !g.is_over() {
                let mv = choose(&g, level, &mut rng).expect("move");
                g.play(&mv).expect("legal");
            }
        }
    }

    #[test]
    fn strong_does_not_read_opponent_hand() {
        let mut g = Game::new(11, 0, Rules::default());
        let mut rng = Rng::new(3);
        for _ in 0..4 {
            let mv = choose(&g, Level::Normal, &mut rng).unwrap();
            g.play(&mv).unwrap();
        }
        let me = g.current();
        let opp = (1 - me) as usize;
        let mut g2 = g.clone();
        for k in 0..g2.hands[opp].len() {
            std::mem::swap(&mut g2.hands[opp][k], &mut g2.deck[k]);
        }
        assert_ne!(g.hands[opp], g2.hands[opp]);
        for level in Level::ALL {
            let a = choose(&g, level, &mut Rng::new(5));
            let b = choose(&g2, level, &mut Rng::new(5));
            assert_eq!(a, b, "{level:?}");
        }
    }

    #[test]
    fn no_move_after_game_over() {
        let rules = Rules {
            turns: 0,
            ..Rules::default()
        };
        let g = Game::new(1, 0, rules);
        assert!(g.is_over());
        for level in Level::ALL {
            assert_eq!(choose(&g, level, &mut Rng::new(1)), None);
        }
    }
}
