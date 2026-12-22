use std::cmp::Ordering;
use std::collections::{BTreeMap, BTreeSet};

use crate::geom::{Pt, Seg};
use crate::rational::Q;

type Edge = (usize, usize);

#[derive(Clone, Debug)]
pub struct Face {
    pub rings: Vec<Vec<Pt>>,
    pub area: Q,
}

fn sides(ring: &[Pt]) -> impl Iterator<Item = (&Pt, &Pt)> {
    ring.iter().zip(ring.iter().cycle().skip(1))
}

fn crossings(ring: &[Pt], y: Q) -> impl Iterator<Item = Q> + '_ {
    sides(ring)
        .filter(move |(a, b)| (a.y > y) != (b.y > y))
        .map(move |(a, b)| a.x + (y - a.y) * (b.x - a.x) / (b.y - a.y))
}

fn encloses(rings: &[Vec<Pt>], p: &Pt) -> bool {
    let to_the_right = |ring| crossings(ring, p.y).filter(|x| p.x < *x).count();
    rings.iter().map(|r| to_the_right(r)).sum::<usize>() % 2 == 1
}

fn twice_signed_area(ring: &[Pt]) -> Q {
    sides(ring).fold(Q::ZERO, |sum, (a, b)| sum + (a.x * b.y - b.x * a.y))
}

impl Face {
    pub fn contains(&self, p: &Pt) -> bool {
        encloses(&self.rings, p)
    }

    pub fn interior_point(&self) -> Pt {
        let ys: BTreeSet<Q> = self.rings.iter().flatten().map(|p| p.y).collect();
        let mut lowest = ys.into_iter();
        let y = Q::mid(lowest.next().unwrap(), lowest.next().unwrap());
        let mut xs: Vec<Q> = self.rings.iter().flat_map(|r| crossings(r, y)).collect();
        xs.sort();
        let mut walls: Vec<Q> = Vec::with_capacity(xs.len());
        for x in xs {
            if walls.last() == Some(&x) {
                walls.pop();
            } else {
                walls.push(x);
            }
        }
        Pt::new(Q::mid(walls[0], walls[1]), y)
    }
}

pub fn split_points(s: &Seg, others: &[Seg]) -> Vec<Pt> {
    let crossings = others.iter().filter_map(|o| s.intersect(o));
    let mut pts: Vec<Pt> = crossings.chain([s.p, s.q]).collect();
    pts.sort();
    pts.dedup();
    pts
}

struct Graph {
    verts: Vec<Pt>,
    edges: Vec<Edge>,
}

impl Graph {
    fn new(segs: &[Seg]) -> Graph {
        let mut ids: BTreeMap<Pt, usize> = BTreeMap::new();
        let mut verts: Vec<Pt> = Vec::new();
        let mut adj: Vec<BTreeSet<usize>> = Vec::new();
        for s in segs {
            let mut prev = None;
            for p in split_points(s, segs) {
                let v = *ids.entry(p).or_insert_with(|| {
                    verts.push(p);
                    adj.push(BTreeSet::new());
                    verts.len() - 1
                });
                if let Some(u) = prev.replace(v) {
                    adj[u].insert(v);
                    adj[v].insert(u);
                }
            }
        }
        prune_leaves(&mut adj);
        let edges = adj.iter().enumerate();
        let edges = edges.flat_map(|(u, nbrs)| nbrs.range(u..).map(move |&v| (u, v)));
        Graph {
            edges: edges.collect(),
            verts,
        }
    }

    fn direction(&self, (from, to): Edge) -> (Q, Q) {
        let (a, b) = (self.verts[from], self.verts[to]);
        (b.x - a.x, b.y - a.y)
    }

    fn cycles(&self) -> Vec<Vec<usize>> {
        let halves: Vec<Edge> = self
            .edges
            .iter()
            .flat_map(|&(u, v)| [(u, v), (v, u)])
            .collect();
        let mut out: Vec<Vec<usize>> = vec![Vec::new(); self.verts.len()];
        for (h, &(from, _)) in halves.iter().enumerate() {
            out[from].push(h);
        }
        let mut pos = vec![0; halves.len()];
        for list in &mut out {
            list.sort_by(|&a, &b| angle_cmp(self.direction(halves[a]), self.direction(halves[b])));
            for (k, &h) in list.iter().enumerate() {
                pos[h] = k;
            }
        }
        let mut visited = vec![false; halves.len()];
        let mut cycles = Vec::new();
        for start in 0..halves.len() {
            let mut ring = Vec::new();
            let mut h = start;
            while !visited[h] {
                visited[h] = true;
                let (from, to) = halves[h];
                ring.push(from);
                h = out[to][(pos[h ^ 1] + out[to].len() - 1) % out[to].len()];
            }
            if !ring.is_empty() {
                cycles.push(ring);
            }
        }
        cycles
    }

    fn components(&self) -> Vec<usize> {
        let mut component: Vec<usize> = (0..self.verts.len()).collect();
        for &(u, v) in &self.edges {
            let (from, to) = (component[u], component[v]);
            if from != to {
                for c in component.iter_mut().filter(|c| **c == from) {
                    *c = to;
                }
            }
        }
        component
    }

    fn faces(&self) -> Vec<Face> {
        let component = self.components();
        let mut faces: Vec<(Face, usize)> = Vec::new();
        let mut holes: Vec<(Face, usize)> = Vec::new();
        for cycle in self.cycles() {
            let ring: Vec<Pt> = cycle.iter().map(|&v| self.verts[v]).collect();
            let area = twice_signed_area(&ring) / Q::int(2);
            let target = if area > Q::ZERO {
                &mut faces
            } else {
                &mut holes
            };
            let rings = vec![ring];
            target.push((Face { rings, area }, component[cycle[0]]));
        }
        for (hole, comp) in holes {
            let around = faces
                .iter_mut()
                .filter(|(f, c)| *c != comp && encloses(&f.rings[..1], &hole.rings[0][0]))
                .min_by_key(|(f, _)| twice_signed_area(&f.rings[0]));
            if let Some((face, _)) = around {
                face.rings.extend(hole.rings);
                face.area = face.area + hole.area;
            }
        }
        faces.into_iter().map(|(f, _)| f).collect()
    }
}

fn angle_cmp(a: (Q, Q), b: (Q, Q)) -> Ordering {
    let lower_half = |(x, y): (Q, Q)| y < Q::ZERO || (y.is_zero() && x < Q::ZERO);
    lower_half(a)
        .cmp(&lower_half(b))
        .then_with(|| (a.1 * b.0).cmp(&(a.0 * b.1)))
}

fn prune_leaves(adj: &mut [BTreeSet<usize>]) {
    let mut stack: Vec<usize> = (0..adj.len()).filter(|&v| adj[v].len() == 1).collect();
    while let Some(v) = stack.pop() {
        if let Some(u) = adj[v].pop_first() {
            adj[u].remove(&v);
            if adj[u].len() == 1 {
                stack.push(u);
            }
        }
    }
}

pub fn bounded_faces(segs: &[Seg]) -> Vec<Face> {
    Graph::new(segs).faces()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::geom::Line;

    fn full(a: i64, b: i64, c: i64) -> Seg {
        Seg::clip(Line::new(a, b, c).unwrap()).unwrap()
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
