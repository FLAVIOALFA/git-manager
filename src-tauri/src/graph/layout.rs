use serde::Serialize;

pub const PALETTE_LEN: usize = 8;

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct LaneRef {
    pub lane: usize,
    pub color: usize,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct GraphRow {
    pub sha: String,
    pub lane: usize,
    pub color: usize,
    pub incoming: Vec<LaneRef>,
    pub outgoing: Vec<LaneRef>,
    pub through: Vec<LaneRef>,
    pub is_merge: bool,
}

#[derive(Default)]
pub struct LaneLayout {
    lanes: Vec<Option<(String, usize)>>,
    next_color: usize,
}

impl LaneLayout {
    pub fn new() -> Self {
        Self::default()
    }

    fn fresh_color(&mut self) -> usize {
        let c = self.next_color % PALETTE_LEN;
        self.next_color += 1;
        c
    }

    fn free_slot(&mut self) -> usize {
        match self.lanes.iter().position(|l| l.is_none()) {
            Some(i) => i,
            None => {
                self.lanes.push(None);
                self.lanes.len() - 1
            }
        }
    }

    pub fn push(&mut self, sha: &str, parents: &[String]) -> GraphRow {
        // 1. Lanes waiting for this commit become incoming; node takes the leftmost.
        let waiting: Vec<usize> = self
            .lanes
            .iter()
            .enumerate()
            .filter(|(_, l)| matches!(l, Some((s, _)) if s == sha))
            .map(|(i, _)| i)
            .collect();
        let incoming: Vec<LaneRef> = waiting
            .iter()
            .map(|&i| LaneRef { lane: i, color: self.lanes[i].as_ref().unwrap().1 })
            .collect();
        let (lane, color) = match waiting.first() {
            Some(&i) => (i, self.lanes[i].as_ref().unwrap().1),
            None => {
                let i = self.free_slot();
                (i, self.fresh_color())
            }
        };
        for &i in &waiting {
            self.lanes[i] = None;
        }

        // 3. Through: every other occupied lane (computed before opening parent lanes).
        let through: Vec<LaneRef> = self
            .lanes
            .iter()
            .enumerate()
            .filter_map(|(i, l)| l.as_ref().map(|(_, c)| LaneRef { lane: i, color: *c }))
            .filter(|r| r.lane != lane)
            .collect();

        // 2. Parents.
        let mut outgoing = Vec::with_capacity(parents.len());
        if let Some(first) = parents.first() {
            if self.lanes.len() <= lane {
                self.lanes.resize(lane + 1, None);
            }
            self.lanes[lane] = Some((first.clone(), color));
            outgoing.push(LaneRef { lane, color });
        }
        for parent in parents.iter().skip(1) {
            let existing = self
                .lanes
                .iter()
                .position(|l| matches!(l, Some((s, _)) if s == parent));
            match existing {
                Some(i) => outgoing.push(LaneRef {
                    lane: i,
                    color: self.lanes[i].as_ref().unwrap().1,
                }),
                None => {
                    let i = self.free_slot();
                    let c = self.fresh_color();
                    self.lanes[i] = Some((parent.clone(), c));
                    outgoing.push(LaneRef { lane: i, color: c });
                }
            }
        }

        while matches!(self.lanes.last(), Some(None)) {
            self.lanes.pop();
        }

        GraphRow {
            sha: sha.to_string(),
            lane,
            color,
            incoming,
            outgoing,
            through,
            is_merge: parents.len() > 1,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn p(s: &[&str]) -> Vec<String> {
        s.iter().map(|x| x.to_string()).collect()
    }
    fn lr(lane: usize, color: usize) -> LaneRef {
        LaneRef { lane, color }
    }

    #[test]
    fn linear_history_single_lane() {
        let mut l = LaneLayout::new();
        let a = l.push("A", &p(&["B"]));
        let b = l.push("B", &p(&["C"]));
        let c = l.push("C", &[]);
        for r in [&a, &b, &c] {
            assert_eq!(r.lane, 0);
            assert_eq!(r.color, a.color);
            assert!(r.through.is_empty());
            assert!(!r.is_merge);
        }
        assert_eq!(a.outgoing, vec![lr(0, a.color)]);
        assert!(a.incoming.is_empty());
        assert_eq!(b.incoming, vec![lr(0, a.color)]);
        assert!(c.outgoing.is_empty());
    }

    #[test]
    fn branch_and_merge() {
        let mut l = LaneLayout::new();
        let m = l.push("M", &p(&["A", "B"]));
        let a = l.push("A", &p(&["R"]));
        let b = l.push("B", &p(&["R"]));
        let r = l.push("R", &[]);

        assert_eq!(m.lane, 0);
        assert!(m.is_merge);
        assert_eq!(m.outgoing, vec![lr(0, 0), lr(1, 1)]);

        assert_eq!(a.lane, 0);
        assert_eq!(a.color, 0);
        assert_eq!(a.incoming, vec![lr(0, 0)]);
        assert_eq!(a.through, vec![lr(1, 1)]);

        assert_eq!(b.lane, 1);
        assert_eq!(b.color, 1);
        assert_eq!(b.incoming, vec![lr(1, 1)]);
        assert_eq!(b.through, vec![lr(0, 0)]);
        assert_eq!(b.outgoing, vec![lr(1, 1)]);

        assert_eq!(r.lane, 0);
        assert_eq!(r.incoming, vec![lr(0, 0), lr(1, 1)]);
        assert!(r.through.is_empty());
        assert!(r.outgoing.is_empty());
    }

    #[test]
    fn octopus_merge() {
        let mut l = LaneLayout::new();
        let m = l.push("M", &p(&["A", "B", "C"]));
        assert_eq!(m.outgoing, vec![lr(0, 0), lr(1, 1), lr(2, 2)]);
        assert!(m.is_merge);
    }

    #[test]
    fn two_unrelated_roots() {
        let mut l = LaneLayout::new();
        let x = l.push("X", &[]);
        assert!(x.outgoing.is_empty());
        let y = l.push("Y", &[]);
        assert!(y.outgoing.is_empty());
        // lane freed after the root: next unrelated commit reuses lane 0
        assert_eq!(y.lane, 0);

        // root on a side lane while another lane stays open
        let mut l = LaneLayout::new();
        l.push("M", &p(&["A", "B"]));
        let a = l.push("A", &[]);
        assert_eq!(a.lane, 0);
        assert_eq!(a.through, vec![lr(1, 1)]);
        // lane 0 freed, lane 1 still waits for B
        let n = l.push("N", &p(&["Z"]));
        assert_eq!(n.lane, 0);
        assert_eq!(n.through, vec![lr(1, 1)]);
        assert_eq!(n.color, 2);
    }

    #[test]
    fn missing_parent_keeps_lane_open() {
        let mut l = LaneLayout::new();
        let a = l.push("A", &p(&["GONE"]));
        assert_eq!(a.outgoing, vec![lr(0, 0)]);
        let b = l.push("B", &[]);
        // lane 0 still waits for GONE, so B opens lane 1
        assert_eq!(b.lane, 1);
        assert_eq!(b.through, vec![lr(0, 0)]);
    }

    #[test]
    fn lane_is_reused_after_free() {
        let mut l = LaneLayout::new();
        l.push("M", &p(&["A", "B"]));
        l.push("A", &p(&["R"]));
        l.push("B", &p(&["R"]));
        l.push("R", &[]);
        // all lanes freed and trimmed
        let n = l.push("N", &[]);
        assert_eq!(n.lane, 0);
        assert!(n.through.is_empty());

        // hole in the middle gets reused
        let mut l = LaneLayout::new();
        l.push("M", &p(&["A", "B", "C"])); // lanes 0,1,2
        l.push("A", &[]); // frees lane 0, lanes 1,2 remain
        let x = l.push("X", &p(&["Q"]));
        assert_eq!(x.lane, 0);
        assert_eq!(x.through, vec![lr(1, 1), lr(2, 2)]);
    }
}
