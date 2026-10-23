use std::io::BufRead;

use serde::Serialize;

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Commit {
    pub sha: String,
    pub parents: Vec<String>,
    pub author_name: String,
    pub author_email: String,
    /// Strict ISO 8601.
    pub date: String,
    pub subject: String,
}

pub const LOG_ARGS: &[&str] = &[
    "log",
    "--all",
    "--topo-order",
    "-z",
    "--format=%H%x1f%P%x1f%an%x1f%ae%x1f%aI%x1f%s",
];

/// Parses one `\x1f`-separated log record. Pure: no IO.
pub fn parse_record(rec: &str) -> Option<Commit> {
    let rec = rec.trim_start_matches('\n');
    let mut f = rec.splitn(6, '\x1f');
    let sha = f.next()?;
    let parents = f.next()?;
    let author_name = f.next()?;
    let author_email = f.next()?;
    let date = f.next()?;
    let subject = f.next()?;
    if sha.is_empty() {
        return None;
    }
    Some(Commit {
        sha: sha.to_string(),
        parents: parents.split_whitespace().map(str::to_string).collect(),
        author_name: author_name.to_string(),
        author_email: author_email.to_string(),
        date: date.to_string(),
        subject: subject.to_string(),
    })
}

pub struct LogReader<R: BufRead> {
    reader: R,
}

impl<R: BufRead> LogReader<R> {
    pub fn new(reader: R) -> Self {
        Self { reader }
    }

    /// Reads up to the next `\0`; skips blank/malformed records; `None` at EOF.
    pub fn next_commit(&mut self) -> Option<Commit> {
        let mut buf = Vec::new();
        loop {
            buf.clear();
            let n = self.reader.read_until(b'\0', &mut buf).ok()?;
            if n == 0 {
                return None;
            }
            if buf.last() == Some(&0) {
                buf.pop();
            }
            if let Some(c) = parse_record(&String::from_utf8_lossy(&buf)) {
                return Some(c);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    fn rec(parents: &str, subject: &str) -> String {
        format!("abc123\x1f{parents}\x1fAna Pérez\x1fana@x.com\x1f2020-01-01T00:00:00+00:00\x1f{subject}")
    }

    #[test]
    fn zero_parents() {
        let c = parse_record(&rec("", "root")).unwrap();
        assert_eq!(c.sha, "abc123");
        assert!(c.parents.is_empty());
        assert_eq!(c.author_name, "Ana Pérez");
        assert_eq!(c.author_email, "ana@x.com");
        assert_eq!(c.date, "2020-01-01T00:00:00+00:00");
        assert_eq!(c.subject, "root");
    }

    #[test]
    fn one_parent() {
        assert_eq!(parse_record(&rec("p1", "s")).unwrap().parents, vec!["p1"]);
    }

    #[test]
    fn two_parents() {
        assert_eq!(parse_record(&rec("p1 p2", "merge")).unwrap().parents, vec!["p1", "p2"]);
    }

    #[test]
    fn empty_subject() {
        assert_eq!(parse_record(&rec("p1", "")).unwrap().subject, "");
    }

    #[test]
    fn emoji_and_quotes_subject() {
        let s = "línea\"con comillas 🚀";
        assert_eq!(parse_record(&rec("", s)).unwrap().subject, s);
    }

    #[test]
    fn leading_newline_is_ignored() {
        assert_eq!(parse_record(&format!("\n{}", rec("", "x"))).unwrap().sha, "abc123");
    }

    #[test]
    fn malformed_record_is_none() {
        assert!(parse_record("").is_none());
        assert!(parse_record("only\x1ftwo").is_none());
    }

    #[test]
    fn reader_yields_three_then_none() {
        let data = format!("{}\0\n{}\0\n{}\0", rec("", "a"), rec("p", "b"), rec("p q", "c"));
        let mut r = LogReader::new(Cursor::new(data.into_bytes()));
        assert_eq!(r.next_commit().unwrap().subject, "a");
        assert_eq!(r.next_commit().unwrap().subject, "b");
        assert_eq!(r.next_commit().unwrap().subject, "c");
        assert!(r.next_commit().is_none());
        assert!(r.next_commit().is_none());
    }

    #[test]
    fn reader_handles_missing_final_nul() {
        let data = format!("{}\0{}", rec("", "a"), rec("", "b"));
        let mut r = LogReader::new(Cursor::new(data.into_bytes()));
        assert_eq!(r.next_commit().unwrap().subject, "a");
        assert_eq!(r.next_commit().unwrap().subject, "b");
        assert!(r.next_commit().is_none());
    }
}
