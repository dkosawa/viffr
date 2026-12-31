//! Terminal projection adapter. Only this component answers terminal queries.
use crate::core::{Decoder, Replay};

#[derive(Default)]
struct Replies(Vec<u8>);
impl vt100::Callbacks for Replies {
    fn unhandled_csi(
        &mut self,
        screen: &mut vt100::Screen,
        i1: Option<u8>,
        i2: Option<u8>,
        params: &[&[u16]],
        c: char,
    ) {
        let first = params.first().and_then(|v| v.first()).copied().unwrap_or(0);
        if i1 == Some(b'?') && i2 == Some(b'$') && c == 'p' {
            let enabled = match first {
                1 => Some(screen.application_cursor()),
                25 => Some(!screen.hide_cursor()),
                1049 => Some(screen.alternate_screen()),
                2004 => Some(screen.bracketed_paste()),
                _ => None,
            };
            self.0.extend_from_slice(
                format!(
                    "\x1b[?{first};{}$y",
                    enabled.map_or(0, |yes| if yes { 1 } else { 2 })
                )
                .as_bytes(),
            );
            return;
        }
        if i2.is_some() {
            return;
        }
        let reply = match (i1, c, first) {
            (None, 'n', 5) => "\x1b[0n".into(),
            (None | Some(b'?'), 'n', 6) => {
                let (row, col) = screen.cursor_position();
                format!(
                    "\x1b[{}{};{}R",
                    if i1.is_some() { "?" } else { "" },
                    row + 1,
                    col + 1
                )
            }
            (None, 'c', 0) => "\x1b[?1;2c".into(),
            (Some(b'>'), 'c', 0) => "\x1b[>0;1;0c".into(),
            (Some(b'?'), 'u', 0) => "\x1b[?0u".into(),
            (None, 't', 18) => {
                let (rows, cols) = screen.size();
                format!("\x1b[8;{rows};{cols}t")
            }
            _ => String::new(),
        };
        self.0.extend_from_slice(reply.as_bytes());
    }
    fn unhandled_osc(&mut self, _: &mut vt100::Screen, params: &[&[u8]]) {
        if params.len() == 2 && params[1] == b"?" {
            match params[0] {
                b"10" => self
                    .0
                    .extend_from_slice(b"\x1b]10;rgb:dddd/dddd/dddd\x1b\\"),
                b"11" => self
                    .0
                    .extend_from_slice(b"\x1b]11;rgb:1111/1111/1111\x1b\\"),
                _ => (),
            }
        }
    }
}

/// Do not publish half an escape sequence: a snapshot cursor must be a safe replay boundary.
#[derive(Default)]
struct Framer {
    pending: Vec<u8>,
    state: u8,
}
impl Framer {
    fn push(&mut self, bytes: &[u8]) -> Vec<u8> {
        let mut output = Vec::new();
        for &b in bytes {
            self.pending.push(b);
            self.state = match (self.state, b) {
                (_, 0x18 | 0x1a) => 0, // CAN / SUB cancel a sequence
                (0, 0x1b) => 1,
                (0, _) => 0,
                (1, b'[') => 2,
                (1, b']') => 3,
                (1, b'P' | b'_' | b'^' | b'X') => 5,
                (1, 0x20..=0x2f) => 1,
                (1, 0x1b) => 1,
                (1, _) => 0,
                (2, 0x40..=0x7e) => 0,
                (2, 0x1b) => 1,
                (2, _) => 2,
                (3, 7) => 0,
                (3, 0x1b) => 4,
                (3, _) => 3,
                (4, b'\\' | 7) => 0,
                (4, 0x1b) => 4,
                (4, _) => 3,
                (5, 0x1b) => 6,
                (5, _) => 5,
                (6, b'\\') => 0,
                (6, 0x1b) => 6,
                (6, _) => 5,
                _ => 0,
            };
            if self.state == 0 {
                output.append(&mut self.pending);
            }
            // Bound malformed/application-controlled strings. Cancel them consistently in both parsers.
            if self.pending.len() > 65536 {
                self.pending.clear();
                self.state = 0;
                output.push(0x18);
            }
        }
        output
    }
}

pub struct Screen {
    parser: vt100::Parser<Replies>,
    decoder: Decoder,
    framer: Framer,
    pub replay: Replay,
}
impl Screen {
    pub fn new() -> Self {
        Self {
            parser: vt100::Parser::new_with_callbacks(28, 100, 2000, Replies::default()),
            decoder: Decoder::default(),
            framer: Framer::default(),
            replay: Replay::new(512 * 1024),
        }
    }
    pub fn feed(&mut self, bytes: &[u8], eof: bool) -> (String, Vec<u8>) {
        let text = self.decoder.push(bytes, eof);
        let complete = self.framer.push(text.as_bytes());
        let text = String::from_utf8_lossy(&complete).into_owned();
        if !text.is_empty() {
            self.parser.process(text.as_bytes());
            self.replay.append(text.clone());
        }
        (text, std::mem::take(&mut self.parser.callbacks_mut().0))
    }
    pub fn resize(&mut self, cols: u16, rows: u16) {
        self.parser.screen_mut().set_size(rows, cols);
        self.replay.invalidate();
    }
    pub fn size(&self) -> (u16, u16) {
        let (rows, cols) = self.parser.screen().size();
        (cols, rows)
    }
    pub fn tail(&self) -> String {
        let contents = self.parser.screen().contents();
        contents
            .lines()
            .rev()
            .take(12)
            .collect::<Vec<_>>()
            .into_iter()
            .rev()
            .collect::<Vec<_>>()
            .join("\n")
    }
    pub fn snapshot(&self) -> String {
        // Clone the projection, not the live parser. Include the underlying normal screen
        // when an alternate-screen app is open so leaving that app restores shell content.
        let mut normal = vt100::Parser::new(28, 100, 2000);
        *normal.screen_mut() = self.parser.screen().clone();
        let alternate = normal.screen().alternate_screen();
        if alternate {
            normal.process(b"\x1b[?1049l");
        }
        let mut screen = normal.screen().clone();
        let (rows, cols) = screen.size();
        screen.set_scrollback(usize::MAX);
        let count = screen.scrollback();
        let mut history = std::collections::VecDeque::new();
        let mut history_bytes = 0;
        // Serialize bounded history row by row before the visible normal screen.
        for offset in (1..=count).rev() {
            screen.set_scrollback(offset);
            let mut row_bytes = b"\x1b[0m".to_vec();
            if let Some(row) = screen.rows_formatted(0, cols).next() {
                row_bytes.extend(row);
            }
            row_bytes.extend_from_slice(b"\r\n");
            history_bytes += row_bytes.len();
            history.push_back(row_bytes);
            while history_bytes > 512 * 1024 {
                history_bytes -= history.pop_front().unwrap().len();
            }
        }
        let mut bytes = history.into_iter().flatten().collect::<Vec<_>>();
        screen.set_scrollback(0);
        // Establish enough rows that cursor-positioning cannot overwrite the emitted history.
        for _ in 1..rows {
            bytes.extend_from_slice(b"\r\n");
        }
        bytes.extend(screen.state_formatted());
        if alternate {
            bytes.extend_from_slice(b"\x1b[?1049h");
            bytes.extend(self.parser.screen().state_formatted());
        }
        String::from_utf8_lossy(&bytes).into_owned()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn shrinking_after_dashboard_resize_preserves_every_tick() {
        let mut screen = Screen::new();
        screen.resize(84, 23);
        for tick in 1..=28 {
            screen.feed(format!("tick {tick:03}\r\n").as_bytes(), false);
        }
        screen.resize(89, 31);
        for tick in 29..=35 {
            screen.feed(format!("tick {tick:03}\r\n").as_bytes(), false);
        }
        screen.resize(84, 23);
        for tick in 36..=42 {
            screen.feed(format!("tick {tick:03}\r\n").as_bytes(), false);
        }
        let snapshot = screen.snapshot();
        for tick in 1..=42 {
            assert!(
                snapshot.contains(&format!("tick {tick:03}")),
                "Missing tick {tick}"
            );
        }
    }
    #[test]
    fn shrink_preserves_saved_cursor_and_styled_normal_rows_under_alternate_screen() {
        let mut screen = Screen::new();
        screen.resize(20, 6);
        screen.feed(b"one\r\ntwo\r\nthree\r\nfour\r\n\x1b[31mfive\x1b[0m", false);
        screen.feed(b"\x1b[?1049h\x1b[2J\x1b[Heditor", false);
        screen.resize(20, 3);
        assert!(screen.parser.screen().alternate_screen());
        assert_eq!(screen.parser.screen().contents(), "editor");
        screen.feed(b"\x1b[?1049l!", false);
        assert_eq!(screen.parser.screen().contents(), "three\nfour\nfive!");
        assert_eq!(screen.parser.screen().cursor_position(), (2, 5));
        assert_eq!(
            screen.parser.screen().cell(2, 0).unwrap().fgcolor(),
            vt100::Color::Idx(1)
        );
        let snapshot = screen.snapshot();
        for line in ["one", "two", "three", "four", "five"] {
            assert!(snapshot.contains(line));
        }
    }
    #[test]
    fn shrink_discards_unused_bottom_rows_before_scrolling_content() {
        let mut screen = Screen::new();
        screen.resize(20, 10);
        screen.feed(b"first\r\nsecond", false);
        screen.resize(20, 3);
        assert_eq!(screen.parser.screen().contents(), "first\nsecond");
        assert_eq!(screen.parser.screen().cursor_position(), (1, 6));
        let mut copy = screen.parser.screen().clone();
        copy.set_scrollback(usize::MAX);
        assert_eq!(copy.scrollback(), 0);
    }
    #[test]
    fn split_escape_and_utf8_have_consistent_cursors() {
        let mut screen = Screen::new();
        screen.feed(b"hello\x1b[3", false);
        assert_eq!(screen.replay.read(Some(0)).unwrap(), "hello");
        screen.feed(b"1mred\x1b[0m", false);
        assert!(screen.snapshot().contains("red"));
        let mut restored = vt100::Parser::new(28, 100, 2000);
        restored.process(screen.snapshot().as_bytes());
        assert_eq!(
            restored.screen().contents(),
            screen.parser.screen().contents()
        );
    }
    #[test]
    fn terminal_queries_are_answered_without_a_browser() {
        let mut screen = Screen::new();
        let (_, replies) = screen.feed(b"hi\x1b[6n\x1b[5n", false);
        assert_eq!(replies, b"\x1b[1;3R\x1b[0n");
    }
    #[test]
    fn alternate_screen_and_normal_buffer_restore() {
        let mut screen = Screen::new();
        screen.feed(b"shell\x1b[?1049h\x1b[2J\x1b[Heditor\x1b[?2004h", false);
        let mut restored = vt100::Parser::new(28, 100, 2000);
        restored.process(screen.snapshot().as_bytes());
        assert_eq!(restored.screen().contents(), "editor");
        assert!(restored.screen().alternate_screen());
        assert!(restored.screen().bracketed_paste());
        restored.process(b"\x1b[?1049l");
        assert_eq!(restored.screen().contents(), "shell");
    }
    #[test]
    fn scrollback_retains_rows_without_color_bleed() {
        let mut screen = Screen::new();
        screen.resize(20, 4);
        screen.feed(
            b"\x1b[31mred\x1b[0m\r\nplain\r\nthird\r\nfourth\r\nfifth\r\nsixth",
            false,
        );
        let mut restored = vt100::Parser::new(4, 20, 2000);
        restored.process(screen.snapshot().as_bytes());
        assert_eq!(
            restored.screen().contents(),
            screen.parser.screen().contents()
        );
        restored.screen_mut().set_scrollback(usize::MAX);
        assert_eq!(restored.screen().cell(0, 0).unwrap().contents(), "r");
        assert_eq!(
            restored.screen().cell(0, 0).unwrap().fgcolor(),
            vt100::Color::Idx(1)
        );
        assert_eq!(
            restored.screen().cell(1, 0).unwrap().fgcolor(),
            vt100::Color::Default
        );
    }
    #[test]
    fn all_chunk_boundaries_produce_the_same_projection() {
        let transcript =
            "start\r\n🦀\x1b[31mred\x1b[0m\x1b[?1049h\x1b[2J\x1b[Heditor\x1b[?1049l\r\ndone"
                .as_bytes();
        let mut reference = Screen::new();
        reference.feed(transcript, true);
        for split in 0..=transcript.len() {
            let mut screen = Screen::new();
            screen.feed(&transcript[..split], false);
            screen.feed(&transcript[split..], true);
            assert_eq!(screen.snapshot(), reference.snapshot(), "split at {split}");
        }
    }
    #[test]
    fn malformed_strings_are_bounded_and_cancelled() {
        let mut screen = Screen::new();
        screen.feed(b"\x1b]", false);
        screen.feed(&vec![b'a'; 70000], false);
        screen.feed(b"\x18\r\nAFTER", false);
        assert!(screen.framer.pending.len() < 65537);
        assert!(screen.tail().contains("AFTER"));
    }
}
