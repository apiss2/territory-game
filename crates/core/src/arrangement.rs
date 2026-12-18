//! 線分の集合が作る平面グラフから、閉じた領域（有界な面）を列挙する。
//!
//! 手順:
//! 1. 線分どうしの交点で分割して頂点と辺を作る
//! 2. 次数1の頂点を繰り返し取り除く（行き止まりの線は領域を囲まないため）
//! 3. 半辺（half-edge）を角度順に並べて面をたどる。左手に面を見るので有界な面は反時計回り
//! 4. 連結成分の外周（時計回りの閉路）を、それを含む最小の面の穴として割り当てる

use std::cmp::Ordering;
use std::collections::{BTreeMap, BTreeSet};

use crate::geom::{Pt, Seg};
use crate::rational::Q;

/// 有界な面。`rings[0]` が外周（反時計回り）、残りが穴（時計回り）。
/// 橋（同じ面の両側に接する辺）は外周の閉路に往復で含まれることがある。
#[derive(Clone, Debug)]
pub struct Face {
    pub rings: Vec<Vec<Pt>>,
    pub area: Q,
}

/// 偶奇規則で点が多角形群の内側にあるか。点が境界上にある場合の結果は不定なので、
/// 呼び出し側で境界上の点を渡さないようにする。
pub fn even_odd(rings: &[Vec<Pt>], p: &Pt) -> bool {
    let mut inside = false;
    for ring in rings {
        let n = ring.len();
        for i in 0..n {
            let a = &ring[i];
            let b = &ring[(i + 1) % n];
            if (a.y > p.y) != (b.y > p.y) {
                let x = a.x + (p.y - a.y) * (b.x - a.x) / (b.y - a.y);
                if p.x < x {
                    inside = !inside;
                }
            }
        }
    }
    inside
}

/// 符号付き面積の2倍（反時計回りが正）
fn twice_signed_area(ring: &[Pt]) -> Q {
    let n = ring.len();
    let mut s = Q::ZERO;
    for i in 0..n {
        let a = &ring[i];
        let b = &ring[(i + 1) % n];
        s = s + (a.x * b.y - b.x * a.y);
    }
    s
}

impl Face {
    pub fn contains(&self, p: &Pt) -> bool {
        even_odd(&self.rings, p)
    }

    /// 面の内部にある点を1つ返す。
    /// 頂点の y 座標の最小値と2番目の値の中間を水平線で切り、最初の区間の中点を取る。
    pub fn interior_point(&self) -> Pt {
        let mut ys: Vec<Q> = self.rings.iter().flatten().map(|p| p.y).collect();
        ys.sort();
        ys.dedup();
        let y0 = Q::mid(ys[0], ys[1]);
        let mut xs: Vec<Q> = Vec::new();
        for ring in &self.rings {
            let n = ring.len();
            for i in 0..n {
                let a = &ring[i];
                let b = &ring[(i + 1) % n];
                if (a.y > y0) != (b.y > y0) {
                    xs.push(a.x + (y0 - a.y) * (b.x - a.x) / (b.y - a.y));
                }
            }
        }
        xs.sort();
        // 橋は同じ x で2回交差するので、隣り合う同値のペアを取り除く
        let mut cleaned: Vec<Q> = Vec::with_capacity(xs.len());
        for x in xs {
            if cleaned.last() == Some(&x) {
                cleaned.pop();
            } else {
                cleaned.push(x);
            }
        }
        Pt::new(Q::mid(cleaned[0], cleaned[1]), y0)
    }
}

/// 線分 `s` 上の点（端点と他の線分との交点）を、線分に沿った順に並べて返す
pub fn split_points(s: &Seg, others: &[Seg]) -> Vec<Pt> {
    let mut pts = vec![s.p, s.q];
    for o in others {
        if let Some(p) = s.intersect(o) {
            pts.push(p);
        }
    }
    // 直線上の点は辞書順で並べると線分に沿った順になる
    pts.sort();
    pts.dedup();
    pts
}

/// 方向ベクトルの偏角で比較する（0 ≤ θ < 2π の順）
fn angle_cmp(a: &(Q, Q), b: &(Q, Q)) -> Ordering {
    let half = |d: &(Q, Q)| -> u8 {
        if d.1 > Q::ZERO || (d.1.is_zero() && d.0 > Q::ZERO) {
            0
        } else {
            1
        }
    };
    let (ha, hb) = (half(a), half(b));
    if ha != hb {
        return ha.cmp(&hb);
    }
    let cross = a.0 * b.1 - a.1 * b.0;
    if cross > Q::ZERO {
        Ordering::Less
    } else if cross < Q::ZERO {
        Ordering::Greater
    } else {
        Ordering::Equal
    }
}

struct Dsu(Vec<usize>);

impl Dsu {
    fn find(&mut self, x: usize) -> usize {
        let mut r = x;
        while self.0[r] != r {
            r = self.0[r];
        }
        let mut c = x;
        while self.0[c] != r {
            let n = self.0[c];
            self.0[c] = r;
            c = n;
        }
        r
    }
    fn union(&mut self, a: usize, b: usize) {
        let (ra, rb) = (self.find(a), self.find(b));
        if ra != rb {
            self.0[ra] = rb;
        }
    }
}

/// 線分の集合が囲む有界な面をすべて返す。
/// 前提: 異なる線分が同一直線上で重なることはない（ルールで同じ直線を禁止している）。
pub fn bounded_faces(segs: &[Seg]) -> Vec<Face> {
    // 1. 頂点と辺
    let mut vid: BTreeMap<Pt, usize> = BTreeMap::new();
    let mut verts: Vec<Pt> = Vec::new();
    let mut edges: BTreeSet<(usize, usize)> = BTreeSet::new();
    for (i, s) in segs.iter().enumerate() {
        let others: Vec<Seg> = segs.iter().enumerate().filter(|(j, _)| *j != i).map(|(_, o)| *o).collect();
        let pts = split_points(s, &others);
        let ids: Vec<usize> = pts
            .iter()
            .map(|p| {
                *vid.entry(*p).or_insert_with(|| {
                    verts.push(*p);
                    verts.len() - 1
                })
            })
            .collect();
        for w in ids.windows(2) {
            let (u, v) = (w[0].min(w[1]), w[0].max(w[1]));
            edges.insert((u, v));
        }
    }

    // 2. 次数1の頂点を取り除く
    let nv = verts.len();
    let mut adj: Vec<BTreeSet<usize>> = vec![BTreeSet::new(); nv];
    for &(u, v) in &edges {
        adj[u].insert(v);
        adj[v].insert(u);
    }
    let mut stack: Vec<usize> = (0..nv).filter(|&v| adj[v].len() == 1).collect();
    while let Some(v) = stack.pop() {
        if adj[v].len() != 1 {
            continue;
        }
        let u = *adj[v].iter().next().unwrap();
        adj[v].clear();
        adj[u].remove(&v);
        if adj[u].len() == 1 {
            stack.push(u);
        }
    }

    // 3. 半辺。半辺 h の逆向きは h ^ 1
    let mut he_from: Vec<usize> = Vec::new();
    let mut he_to: Vec<usize> = Vec::new();
    let mut alive_edges: Vec<(usize, usize)> = Vec::new();
    for u in 0..nv {
        for &v in &adj[u] {
            if u < v {
                alive_edges.push((u, v));
            }
        }
    }
    alive_edges.sort();
    for &(u, v) in &alive_edges {
        he_from.push(u);
        he_to.push(v);
        he_from.push(v);
        he_to.push(u);
    }
    let nh = he_from.len();
    if nh == 0 {
        return Vec::new();
    }
    let mut out: Vec<Vec<usize>> = vec![Vec::new(); nv];
    for h in 0..nh {
        out[he_from[h]].push(h);
    }
    let dir = |h: usize| -> (Q, Q) {
        let a = &verts[he_from[h]];
        let b = &verts[he_to[h]];
        (b.x - a.x, b.y - a.y)
    };
    let mut pos: Vec<usize> = vec![0; nh];
    for v in 0..nv {
        out[v].sort_by(|&a, &b| angle_cmp(&dir(a), &dir(b)));
        for (k, &h) in out[v].iter().enumerate() {
            pos[h] = k;
        }
    }
    let next = |h: usize| -> usize {
        let v = he_to[h];
        let twin = h ^ 1;
        let list = &out[v];
        let k = pos[twin];
        list[(k + list.len() - 1) % list.len()]
    };

    // 面（閉路）をたどる
    let mut visited = vec![false; nh];
    let mut cycles: Vec<(Vec<usize>, Q)> = Vec::new(); // (頂点列, 2*符号付き面積)
    for start in 0..nh {
        if visited[start] {
            continue;
        }
        let mut ring_v: Vec<usize> = Vec::new();
        let mut h = start;
        while !visited[h] {
            visited[h] = true;
            ring_v.push(he_from[h]);
            h = next(h);
        }
        let ring: Vec<Pt> = ring_v.iter().map(|&v| verts[v]).collect();
        let a2 = twice_signed_area(&ring);
        cycles.push((ring_v, a2));
    }

    // 4. 連結成分
    let mut dsu = Dsu((0..nv).collect());
    for &(u, v) in &alive_edges {
        dsu.union(u, v);
    }
    let ring_pts = |c: &Vec<usize>| -> Vec<Pt> { c.iter().map(|&v| verts[v]).collect() };

    let mut faces: Vec<(Face, usize)> = Vec::new(); // (面, 連結成分)
    let mut holes: Vec<(Vec<Pt>, usize, Q)> = Vec::new();
    for (ring_v, a2) in &cycles {
        let comp = dsu.find(ring_v[0]);
        if *a2 > Q::ZERO {
            faces.push((Face { rings: vec![ring_pts(ring_v)], area: *a2 / Q::int(2) }, comp));
        } else if *a2 < Q::ZERO {
            holes.push((ring_pts(ring_v), comp, a2.abs() / Q::int(2)));
        }
    }
    for (ring, comp, area) in holes {
        let probe = ring[0];
        // 穴を含む面のうち、外周の面積が最小のものに割り当てる
        let mut best: Option<(usize, Q)> = None;
        for (i, (f, fc)) in faces.iter().enumerate() {
            if *fc == comp || !even_odd(&f.rings[..1], &probe) {
                continue;
            }
            let a = outer_area(f);
            if best.map_or(true, |(_, ba)| a < ba) {
                best = Some((i, a));
            }
        }
        if let Some((b, _)) = best {
            let f = &mut faces[b].0;
            f.rings.push(ring);
            f.area = f.area - area;
        }
    }
    faces.into_iter().map(|(f, _)| f).collect()
}

fn outer_area(f: &Face) -> Q {
    twice_signed_area(&f.rings[0])
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::geom::{quadrant_rect, Line, BOARD};

    fn full(a: i64, b: i64, c: i64) -> Seg {
        Seg::clip(Line::new(a, b, c).unwrap(), BOARD).unwrap()
    }

    #[test]
    fn two_lines_enclose_nothing() {
        assert!(bounded_faces(&[full(1, -1, 0), full(1, 1, 0)]).is_empty());
    }

    #[test]
    fn triangle() {
        // y = 0, x = 0, x + y = 4 → 面積 8 の三角形
        let faces = bounded_faces(&[full(0, 1, 0), full(1, 0, 0), full(1, 1, 4)]);
        assert_eq!(faces.len(), 1);
        assert_eq!(faces[0].area, Q::int(8));
        let ip = faces[0].interior_point();
        assert!(faces[0].contains(&ip));
        assert!(faces[0].contains(&Pt::int(1, 1)));
        assert!(!faces[0].contains(&Pt::int(3, 3)));
    }

    #[test]
    fn triangle_with_vertex_outside_board_is_open() {
        // y = 0, x = 0, x + y = 15 の三角形は頂点 (15,0) が盤外なので閉じない
        let faces = bounded_faces(&[full(0, 1, 0), full(1, 0, 0), full(1, 1, 15)]);
        assert!(faces.is_empty());
    }

    #[test]
    fn four_lines_grid() {
        // x=±2, y=±2 の正方形（中央）だけが閉じる
        let faces = bounded_faces(&[full(1, 0, 2), full(1, 0, -2), full(0, 1, 2), full(0, 1, -2)]);
        assert_eq!(faces.len(), 1);
        assert_eq!(faces[0].area, Q::int(16));
    }

    #[test]
    fn board_edges_close_everything() {
        let mut segs = Seg::board_edges().to_vec();
        segs.push(full(1, -1, 0));
        let faces = bounded_faces(&segs);
        assert_eq!(faces.len(), 2);
        let total = faces.iter().fold(Q::ZERO, |a, f| a + f.area);
        assert_eq!(total, Q::int(400));
        // 対角線がちょうど角を通るケースも重複頂点にならない
        for f in &faces {
            assert_eq!(f.area, Q::int(200));
        }
    }

    #[test]
    fn dangling_segment_inside_triangle_is_ignored() {
        // 三角形 x=0, y=0, x+y=8 の中に、第1象限の短い線分 (0,3)-(3,0) がある
        // 線分は両端が三角形の辺（x=0, y=0）に乗るので、三角形を2つに分割する
        let short = Seg::clip(Line::new(1, 1, 3).unwrap(), quadrant_rect(0)).unwrap();
        let faces = bounded_faces(&[full(1, 0, 0), full(0, 1, 0), full(1, 1, 8), short]);
        let mut areas: Vec<Q> = faces.iter().map(|f| f.area).collect();
        areas.sort();
        assert_eq!(areas, vec![Q::new(9, 2), Q::new(55, 2)]);
    }

    #[test]
    fn hole_component() {
        // 大きな三角形の内部に、交わらない小さな三角形（線分3本）がある。
        // 実際のゲームでは起きにくいが、穴の処理を確認する
        let big = [full(1, 0, -6), full(0, 1, -6), full(1, 1, 2)];
        let small = [
            Seg { line: Line::new(1, 0, -4).unwrap(), p: Pt::int(-4, -4), q: Pt::int(-4, -2) },
            Seg { line: Line::new(0, 1, -4).unwrap(), p: Pt::int(-4, -4), q: Pt::int(-2, -4) },
            Seg { line: Line::new(1, 1, -6).unwrap(), p: Pt::int(-4, -2), q: Pt::int(-2, -4) },
        ];
        let mut segs = big.to_vec();
        segs.extend_from_slice(&small);
        let faces = bounded_faces(&segs);
        assert_eq!(faces.len(), 2);
        let mut areas: Vec<Q> = faces.iter().map(|f| f.area).collect();
        areas.sort();
        // 大三角形の面積は 14*14/2 = 98、小三角形は 2
        assert_eq!(areas, vec![Q::int(2), Q::int(96)]);
        let big_face = faces.iter().find(|f| f.area == Q::int(96)).unwrap();
        assert_eq!(big_face.rings.len(), 2);
        assert!(!big_face.contains(&Pt::new(Q::new(-7, 2), Q::new(-7, 2))));
        assert!(big_face.contains(&Pt::int(0, 0)));
        let ip = big_face.interior_point();
        assert!(big_face.contains(&ip));
    }
}
