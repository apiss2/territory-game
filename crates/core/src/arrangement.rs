use std::cmp::Ordering;
use std::collections::{BTreeMap, BTreeSet};

use crate::geom::{Pt, Seg};
use crate::rational::Q;

#[derive(Clone, Debug)]
pub struct Face {
    pub rings: Vec<Vec<Pt>>,
    pub area: Q,
}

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

pub fn split_points(s: &Seg, others: &[Seg]) -> Vec<Pt> {
    let mut pts = vec![s.p, s.q];
    for o in others {
        if let Some(p) = s.intersect(o) {
            pts.push(p);
        }
    }
    pts.sort();
    pts.dedup();
    pts
}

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

fn build_graph(segs: &[Seg]) -> (Vec<Pt>, BTreeSet<(usize, usize)>) {
    let mut vid: BTreeMap<Pt, usize> = BTreeMap::new();
    let mut verts: Vec<Pt> = Vec::new();
    let mut edges: BTreeSet<(usize, usize)> = BTreeSet::new();
    for (i, s) in segs.iter().enumerate() {
        let others: Vec<Seg> = segs
            .iter()
            .enumerate()
            .filter(|(j, _)| *j != i)
            .map(|(_, o)| *o)
            .collect();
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
            edges.insert((w[0].min(w[1]), w[0].max(w[1])));
        }
    }
    (verts, edges)
}

fn prune_leaves(nv: usize, edges: &BTreeSet<(usize, usize)>) -> Vec<(usize, usize)> {
    let mut adj: Vec<BTreeSet<usize>> = vec![BTreeSet::new(); nv];
    for &(u, v) in edges {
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
    let mut alive = Vec::new();
    for (u, nbrs) in adj.iter().enumerate() {
        for &v in nbrs {
            if u < v {
                alive.push((u, v));
            }
        }
    }
    alive.sort();
    alive
}

fn trace_cycles(verts: &[Pt], alive_edges: &[(usize, usize)]) -> Vec<(Vec<usize>, Q)> {
    let mut he_from = Vec::with_capacity(alive_edges.len() * 2);
    let mut he_to = Vec::with_capacity(alive_edges.len() * 2);
    for &(u, v) in alive_edges {
        he_from.push(u);
        he_to.push(v);
        he_from.push(v);
        he_to.push(u);
    }
    let nh = he_from.len();
    let mut out: Vec<Vec<usize>> = vec![Vec::new(); verts.len()];
    for h in 0..nh {
        out[he_from[h]].push(h);
    }
    let dir = |h: usize| -> (Q, Q) {
        let a = &verts[he_from[h]];
        let b = &verts[he_to[h]];
        (b.x - a.x, b.y - a.y)
    };
    let mut pos: Vec<usize> = vec![0; nh];
    for list in &mut out {
        list.sort_by(|&a, &b| angle_cmp(&dir(a), &dir(b)));
        for (k, &h) in list.iter().enumerate() {
            pos[h] = k;
        }
    }
    let mut visited = vec![false; nh];
    let mut cycles: Vec<(Vec<usize>, Q)> = Vec::new();
    for start in 0..nh {
        if visited[start] {
            continue;
        }
        let mut ring_v = Vec::new();
        let mut h = start;
        while !visited[h] {
            visited[h] = true;
            ring_v.push(he_from[h]);
            let v = he_to[h];
            let list = &out[v];
            let k = pos[h ^ 1];
            h = list[(k + list.len() - 1) % list.len()];
        }
        let ring: Vec<Pt> = ring_v.iter().map(|&v| verts[v]).collect();
        cycles.push((ring_v, twice_signed_area(&ring)));
    }
    cycles
}

fn assign_holes(
    verts: &[Pt],
    alive_edges: &[(usize, usize)],
    cycles: Vec<(Vec<usize>, Q)>,
) -> Vec<Face> {
    let mut dsu = Dsu((0..verts.len()).collect());
    for &(u, v) in alive_edges {
        dsu.union(u, v);
    }
    let ring_pts = |c: &[usize]| -> Vec<Pt> { c.iter().map(|&v| verts[v]).collect() };
    let mut faces: Vec<(Face, usize)> = Vec::new();
    let mut holes: Vec<(Vec<Pt>, usize, Q)> = Vec::new();
    for (ring_v, a2) in cycles {
        let comp = dsu.find(ring_v[0]);
        if a2 > Q::ZERO {
            faces.push((
                Face {
                    rings: vec![ring_pts(&ring_v)],
                    area: a2 / Q::int(2),
                },
                comp,
            ));
        } else if a2 < Q::ZERO {
            holes.push((ring_pts(&ring_v), comp, a2.abs() / Q::int(2)));
        }
    }
    for (ring, comp, area) in holes {
        let probe = ring[0];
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

pub fn bounded_faces(segs: &[Seg]) -> Vec<Face> {
    let (verts, edges) = build_graph(segs);
    let alive_edges = prune_leaves(verts.len(), &edges);
    if alive_edges.is_empty() {
        return Vec::new();
    }
    let cycles = trace_cycles(&verts, &alive_edges);
    assign_holes(&verts, &alive_edges, cycles)
}

fn outer_area(f: &Face) -> Q {
    twice_signed_area(&f.rings[0])
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::geom::{Line, BOARD};

    fn full(a: i64, b: i64, c: i64) -> Seg {
        Seg::clip(Line::new(a, b, c).unwrap(), BOARD).unwrap()
    }

    #[test]
    fn two_lines_enclose_nothing() {
        assert!(bounded_faces(&[full(1, -1, 0), full(1, 1, 0)]).is_empty());
    }

    #[test]
    fn triangle() {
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
        let faces = bounded_faces(&[full(0, 1, 0), full(1, 0, 0), full(1, 1, 15)]);
        assert!(faces.is_empty());
    }

    #[test]
    fn four_lines_grid() {
        let faces = bounded_faces(&[full(1, 0, 2), full(1, 0, -2), full(0, 1, 2), full(0, 1, -2)]);
        assert_eq!(faces.len(), 1);
        assert_eq!(faces[0].area, Q::int(16));
    }

    #[test]
    fn chord_segment_splits_triangle() {
        let short = Seg {
            line: Line::new(1, 1, 3).unwrap(),
            p: Pt::int(0, 3),
            q: Pt::int(3, 0),
        };
        let faces = bounded_faces(&[full(1, 0, 0), full(0, 1, 0), full(1, 1, 8), short]);
        let mut areas: Vec<Q> = faces.iter().map(|f| f.area).collect();
        areas.sort();
        assert_eq!(areas, vec![Q::new(9, 2), Q::new(55, 2)]);
    }

    #[test]
    fn hole_component() {
        let big = [full(1, 0, -6), full(0, 1, -6), full(1, 1, 2)];
        let small = [
            Seg {
                line: Line::new(1, 0, -4).unwrap(),
                p: Pt::int(-4, -4),
                q: Pt::int(-4, -2),
            },
            Seg {
                line: Line::new(0, 1, -4).unwrap(),
                p: Pt::int(-4, -4),
                q: Pt::int(-2, -4),
            },
            Seg {
                line: Line::new(1, 1, -6).unwrap(),
                p: Pt::int(-4, -2),
                q: Pt::int(-2, -4),
            },
        ];
        let mut segs = big.to_vec();
        segs.extend_from_slice(&small);
        let faces = bounded_faces(&segs);
        assert_eq!(faces.len(), 2);
        let mut areas: Vec<Q> = faces.iter().map(|f| f.area).collect();
        areas.sort();
        assert_eq!(areas, vec![Q::int(2), Q::int(96)]);
        let big_face = faces.iter().find(|f| f.area == Q::int(96)).unwrap();
        assert_eq!(big_face.rings.len(), 2);
        assert!(!big_face.contains(&Pt::new(Q::new(-7, 2), Q::new(-7, 2))));
        assert!(big_face.contains(&Pt::int(0, 0)));
        let ip = big_face.interior_point();
        assert!(big_face.contains(&ip));
    }
}
