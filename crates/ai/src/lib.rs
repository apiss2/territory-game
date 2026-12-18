//! CPU（弱い / 普通 / 強い）
//!
//! どのレベルも相手の手札は見ない。先読みが必要な「強い」は、相手の手札と山札を
//! 見えないカードからランダムに作り直した局面（determinization）を複数作って評価する。

use tg_core::{Game, LegalMove, Move, Rng, Seg};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Level {
    Weak,
    Normal,
    Strong,
}

impl Level {
    pub fn from_u8(v: u8) -> Option<Level> {
        match v {
            0 => Some(Level::Weak),
            1 => Some(Level::Normal),
            2 => Some(Level::Strong),
            _ => None,
        }
    }
}

/// 「強い」の探索パラメータ
#[derive(Clone, Copy, Debug)]
pub struct StrongParams {
    /// 先読みする候補手の数
    pub candidates: usize,
    /// 候補手ごとの determinization の数
    pub samples: usize,
    /// 自分の次の手の獲得見込みの重み
    pub w_next: f64,
    /// 相手の次の手の獲得見込みの重み
    pub w_opp: f64,
}

impl Default for StrongParams {
    fn default() -> Self {
        // 候補 10 x 4 サンプルとほぼ同じ強さで、思考時間は半分以下（自己対戦で確認）
        StrongParams { candidates: 6, samples: 3, w_next: 0.5, w_opp: 0.8 }
    }
}

/// 自分・相手の線分とそれぞれ何回交わるか
fn crossings(game: &Game, player: u8, seg: &Seg) -> (usize, usize) {
    let mut own = 0;
    let mut opp = 0;
    for p in &game.placed {
        if p.seg.intersect(seg).is_some() {
            if p.owner == player {
                own += 1;
            } else {
                opp += 1;
            }
        }
    }
    (own, opp)
}

/// 1手だけ見た評価: 獲得面積 + 盤面の構造（自分の線との交点が多いほど次に囲みやすい）
fn quick_score(game: &Game, player: u8, m: &LegalMove) -> f64 {
    let gain = game.gain_with(player, &m.seg).to_f64();
    let (own, opp) = crossings(game, player, &m.seg);
    gain + 0.15 * own.min(4) as f64 + 0.03 * opp.min(4) as f64
}

fn best_gain(game: &Game) -> Option<(f64, Move)> {
    let player = game.current();
    let mut best: Option<(f64, Move)> = None;
    for m in game.legal_lines() {
        let g = game.gain_with(player, &m.seg).to_f64();
        if best.map_or(true, |(b, _)| g > b) {
            best = Some((g, m.mv));
        }
    }
    best
}

pub fn choose(game: &Game, level: Level, rng: &mut Rng) -> Option<Move> {
    match level {
        Level::Weak => choose_weak(game, rng),
        Level::Normal => choose_normal(game, rng),
        Level::Strong => choose_strong(game, rng, StrongParams::default()),
    }
}

/// 弱い: ほぼランダム。たまに目の前の獲得だけ拾う
fn choose_weak(game: &Game, rng: &mut Rng) -> Option<Move> {
    let moves = game.legal_moves();
    if moves.is_empty() {
        return None;
    }
    if rng.unit() < 0.35 {
        if let Some((g, mv)) = best_gain(game) {
            if g > 0.0 {
                return Some(mv);
            }
        }
    }
    Some(moves[rng.below(moves.len())].mv)
}

/// 普通: 1手先の評価が最大の手（同点はランダム）
fn choose_normal(game: &Game, rng: &mut Rng) -> Option<Move> {
    let player = game.current();
    let mut best: Option<(f64, Move)> = None;
    for m in game.legal_lines() {
        let s = quick_score(game, player, &m) + rng.unit() * 0.01;
        if best.map_or(true, |(b, _)| s > b) {
            best = Some((s, m.mv));
        }
    }
    best.map(|(_, mv)| mv)
}

/// 強い: 候補手を絞り、相手の最善応手と自分の次の手を determinization で見積もる
pub fn choose_strong(game: &Game, rng: &mut Rng, params: StrongParams) -> Option<Move> {
    let me = game.current();
    let mut cands: Vec<(f64, LegalMove)> = game.legal_lines().into_iter().map(|m| (quick_score(game, me, &m) + rng.unit() * 0.01, m)).collect();
    if cands.is_empty() {
        return None;
    }
    cands.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap());
    cands.truncate(params.candidates);

    let mut best: Option<(f64, Move)> = None;
    for (quick, m) in &cands {
        let mut acc = 0.0;
        for _ in 0..params.samples {
            let mut d = game.determinize(me, rng);
            let gain = d.play(&m.mv).expect("candidate must be legal").to_f64();
            let mut v = gain;
            if !d.is_over() && d.current() != me {
                if let Some((og, omv)) = best_gain(&d) {
                    v -= params.w_opp * og;
                    d.play(&omv).expect("legal");
                }
            }
            if !d.is_over() && d.current() == me {
                if let Some((ng, _)) = best_gain(&d) {
                    v += params.w_next * ng;
                }
            }
            acc += v;
        }
        // 獲得以外の構造点（quick と gain の差）を少しだけ加える
        let structure = *quick - game.gain_with(me, &m.seg).to_f64();
        let value = acc / params.samples as f64 + 0.5 * structure;
        if best.map_or(true, |(b, _)| value > b) {
            best = Some((value, m.mv));
        }
    }
    best.map(|(_, mv)| mv)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tg_core::Rules;

    #[test]
    fn every_level_finishes_a_game() {
        for level in [Level::Weak, Level::Normal, Level::Strong] {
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
        // 相手の手札だけを変えても、同じ乱数なら同じ手を選ぶ
        // 相手の手札と山札の中身を入れ替えても（見えないカードの集合は同じ）、同じ手を選ぶ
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
        for level in [Level::Weak, Level::Normal, Level::Strong] {
            let a = choose(&g, level, &mut Rng::new(5));
            let b = choose(&g2, level, &mut Rng::new(5));
            assert_eq!(a, b, "{level:?}");
        }
    }
}
