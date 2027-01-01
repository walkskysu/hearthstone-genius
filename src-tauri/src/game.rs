//! Turns `Power.log` into the few facts the companion reacts to: whose turn it
//! is, who acted, and who hurt whom. It decides nothing about feelings; that is
//! the reaction director's job (`ui/director.js`).
use serde::Serialize;
use std::collections::{HashMap, VecDeque};
use std::sync::LazyLock;

type Id = u32;
pub type Seat = u8;

const KEEP: usize = 256;

struct Base {
    kind: &'static str,
    health: Option<i32>,
}

// Fallback for entities whose tags have not been logged yet.
static CARDS: LazyLock<HashMap<&str, Base>> = LazyLock::new(|| {
    include_str!("../cards.tsv")
        .lines()
        .filter_map(|row| {
            // id, name, type, attack, health, cost
            let mut fields = row.split('\t');
            let id = fields.next()?;
            let kind = fields.nth(1)?;
            let health = fields.nth(1).and_then(|s| s.parse().ok());
            Some((id, Base { kind, health }))
        })
        .collect()
});

#[derive(Default)]
struct Entity {
    owner: Seat,
    zone: String,
    code: String,
    kind: String,
    health: Option<i32>,
    damage: i32,
    armor: i32,
    legendary: bool,
}

impl Entity {
    fn base(&self) -> Option<&'static Base> {
        CARDS.get(self.code.as_str())
    }
    fn kind(&self) -> &str {
        if self.kind.is_empty() {
            self.base().map_or("", |c| c.kind)
        } else {
            &self.kind
        }
    }
    fn max(&self) -> Option<i32> {
        self.health.or_else(|| self.base()?.health)
    }
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Event {
    /// A card or hero power was played.
    Play { by: Seat },
    /// A character attacked.
    Attack { by: Seat },
    /// Health or armor was lost. `by` is the side whose action caused it, if known.
    Hit {
        owner: Seat,
        hero: bool,
        amount: i32,
        /// Health plus armor left afterwards.
        left: Option<i32>,
        by: Option<Seat>,
    },
    /// A legendary card was drawn from the deck during its owner's turn.
    Legendary { by: Seat },
}
#[derive(Serialize, Clone, Debug)]
pub struct Signal {
    pub seq: u64,
    #[serde(flatten)]
    pub event: Event,
}
#[derive(Serialize, Clone, Debug)]
pub struct View {
    pub phase: &'static str,
    pub turn: u32,
    pub me: Option<Seat>,
    /// The side that can act right now. Empty during the mulligan and between turns.
    pub active: Option<Seat>,
    pub winner: Option<Seat>,
    pub signals: Vec<Signal>,
}

#[derive(Default)]
pub struct Game {
    pub serial: u64,
    pub ended: bool,
    turn: u32,
    /// Past the mulligan. Opening hands are dealt, not drawn.
    begun: bool,
    acting: bool,
    game_id: Id,
    current: Option<Id>,
    /// Moved from deck to hand by the packet being read.
    drawn: Option<Id>,
    turn_owner: Option<Seat>,
    winner: Option<Seat>,
    entities: HashMap<Id, Entity>,
    players: HashMap<Id, Seat>,
    /// Logged by GameState just before CREATE_GAME reaches PowerTaskList, so
    /// they outlive the reset. A hidden opponent is `None`.
    names: [Option<String>; 2],
    blocks: Vec<Option<Seat>>,
    signals: VecDeque<Signal>,
    seq: u64,
    me: Option<Seat>,
}

fn field<'a>(s: &'a str, key: &str) -> Option<&'a str> {
    s.split_ascii_whitespace()
        .find_map(|token| token.strip_prefix(key))
        .map(|v| v.trim_end_matches(']'))
}
fn entity_id(s: &str) -> Option<Id> {
    s.parse().ok().or_else(|| {
        s.starts_with('[')
            .then(|| field(s, "id=")?.parse().ok())
            .flatten()
    })
}
fn seated(seat: Seat) -> Option<Seat> {
    matches!(seat, 1 | 2).then_some(seat)
}

impl Game {
    pub fn active(&self) -> bool {
        self.serial > 0 && !self.ended
    }
    /// Start over. Sequence numbers go on so that readers never miss a signal.
    pub fn reset(&mut self) {
        *self = Self {
            seq: self.seq,
            ..Default::default()
        };
    }
    /// Forget history, for example what happened before the companion started.
    pub fn skip_signals(&mut self) {
        self.signals.clear();
    }
    /// Our own name is always logged; a human opponent's is hidden at first.
    fn named_seat(&self) -> Option<Seat> {
        match &self.names {
            [Some(_), None] => Some(1),
            [None, Some(_)] => Some(2),
            _ => None,
        }
    }
    pub fn view(&self, override_seat: Option<Seat>, since: u64) -> View {
        View {
            phase: if self.ended {
                "ended"
            } else if self.serial == 0 {
                "waiting"
            } else {
                "live"
            },
            turn: self.turn,
            me: override_seat.or_else(|| self.named_seat()).or(self.me),
            active: self.turn_owner.filter(|_| self.acting && !self.ended),
            winner: self.winner,
            signals: self
                .signals
                .iter()
                .filter(|s| s.seq > since)
                .cloned()
                .collect(),
        }
    }
    fn signal(&mut self, event: Event) {
        self.seq += 1;
        if self.signals.len() >= KEEP {
            self.signals.pop_front();
        }
        self.signals.push_back(Signal {
            seq: self.seq,
            event,
        });
    }

    fn player(&self, entity: &str) -> Option<Seat> {
        if let Some(id) = entity_id(entity) {
            return self.players.get(&id).copied();
        }
        let same = |n: &Option<String>| n.as_deref() == Some(entity);
        if let Some(i) = self.names.iter().position(same) {
            return Some(i as Seat + 1);
        }
        if entity == "GameEntity" {
            return None;
        }
        // Some other name. Normally the opponent, whose name was hidden at the start.
        // After a reconnect we are listed as just "You" in the client's language, so
        // a new name is ours, and the opponent stays unknown.
        let me = self.named_seat().or(self.me)?;
        let listed = self.names[me as usize - 1].as_deref();
        let ours = !entity.starts_with("UNKNOWN") && listed.is_some_and(|n| !n.contains('#'));
        Some(if ours { me } else { 3 - me })
    }
    fn player_tag(&mut self, seat: Seat, tag: &str, val: &str) {
        match (tag, val) {
            ("CURRENT_PLAYER", "1") => self.turn_owner = Some(seat),
            ("PLAYSTATE", "WON") => self.winner = Some(seat),
            ("PLAYSTATE", "LOST") => self.winner = Some(3 - seat),
            // A draw can follow a LOST logged for either side.
            ("PLAYSTATE", "TIED") => self.winner = None,
            _ => {}
        }
    }

    // References in TAG_CHANGE often describe the state *before* the packet.
    // Fill missing values only. The tags themselves take precedence.
    fn reference(&mut self, id: Id, raw: &str, card: Option<&str>, change: bool) {
        let e = self.entities.entry(id).or_default();
        let code = card.or_else(|| field(raw, "cardId=")).unwrap_or("");
        if change {
            *e = Entity {
                owner: e.owner,
                zone: std::mem::take(&mut e.zone),
                ..Default::default()
            };
        }
        if !code.is_empty() && code != e.code && (e.code.is_empty() || card.is_some()) {
            e.code = code.to_owned();
        }
        if e.owner == 0 {
            e.owner = field(raw, "player=")
                .and_then(|v| v.parse().ok())
                .unwrap_or(0);
        }
        if e.zone.is_empty() {
            e.zone = field(raw, "zone=").unwrap_or("").to_owned();
        }
    }
    /// Without names (for example against the AI) our side is the one whose hand
    /// is readable. One revealed card can be the opponent's, so wait for two.
    fn infer_seat(&mut self, id: Id) {
        if self.me.is_some() {
            return;
        }
        let shown = |e: &Entity| e.zone == "HAND" && !e.code.is_empty();
        let Some(owner) = self
            .entities
            .get(&id)
            .filter(|e| shown(e))
            .and_then(|e| seated(e.owner))
        else {
            return;
        };
        let cards = self
            .entities
            .values()
            .filter(|e| e.owner == owner && shown(e));
        if cards.take(2).count() == 2 {
            self.me = Some(owner);
        }
    }
    fn tag(&mut self, id: Id, tag: &str, val: &str, delta: bool) {
        if id == self.game_id {
            match tag {
                "TURN" => self.turn = val.parse().unwrap_or(self.turn),
                "STATE" if matches!(val, "COMPLETE" | "3") => self.ended = true,
                "STEP" if val == "FINAL_GAMEOVER" => self.ended = true,
                "STEP" => {
                    self.begun |= val.starts_with("MAIN_");
                    self.acting = val == "MAIN_ACTION";
                }
                _ => {}
            }
            return;
        }
        if let Some(&seat) = self.players.get(&id) {
            return self.player_tag(seat, tag, val);
        }
        let e = self.entities.entry(id).or_default();
        let mut loss = 0;
        match tag {
            "CONTROLLER" => e.owner = val.parse().unwrap_or(0),
            "ZONE" => {
                let zone = match val {
                    "1" => "PLAY",
                    "2" => "DECK",
                    "3" => "HAND",
                    "4" => "GRAVEYARD",
                    _ => val,
                };
                if e.zone == "DECK" && zone == "HAND" {
                    self.drawn = Some(id);
                }
                e.zone = zone.to_owned();
            }
            "RARITY" => e.legendary = matches!(val, "LEGENDARY" | "5"),
            "CARDTYPE" => {
                e.kind = match val {
                    "3" => "HERO",
                    "4" => "MINION",
                    _ => val,
                }
                .to_owned()
            }
            "HEALTH" => e.health = val.parse().ok(),
            "DAMAGE" | "ARMOR" => {
                let Ok(n) = val.parse::<i32>() else { return };
                let n = n.max(0);
                if tag == "DAMAGE" {
                    loss = n - e.damage;
                    e.damage = n;
                } else {
                    loss = e.armor - n;
                    e.armor = n;
                }
            }
            _ => {}
        }
        if delta && loss > 0 && e.zone == "PLAY" {
            let hero = e.kind() == "HERO";
            if let (true, Some(owner)) = (hero || e.kind() == "MINION", seated(e.owner)) {
                let left = e.max().map(|n| (n - e.damage).max(0) + e.armor);
                let by = self.blocks.iter().rev().find_map(|b| *b);
                self.signal(Event::Hit {
                    owner,
                    hero,
                    amount: loss,
                    left,
                    by,
                });
            }
        }
        self.infer_seat(id);
    }

    /// A card's tags follow its zone, so look at it once the packet is complete.
    fn finish_draw(&mut self) {
        let Some(e) = self.drawn.take().and_then(|id| self.entities.get(&id)) else {
            return;
        };
        if let (true, true, Some(by)) = (self.begun, e.legendary, seated(e.owner)) {
            if self.turn_owner == Some(by) {
                self.signal(Event::Legendary { by });
            }
        }
    }

    fn block(&mut self, s: &str) {
        let source = s
            .split_once(" Entity=")
            .map_or("", |(_, r)| r.split(" EffectCardId=").next().unwrap_or(r));
        let by = match entity_id(source) {
            Some(id) if id != self.game_id => {
                self.reference(id, source, None, false);
                seated(self.entities[&id].owner)
            }
            _ => None,
        };
        // Only blocks started by a person count as actions, not nested effects.
        if let (true, Some(by)) = (self.blocks.is_empty(), by) {
            match field(s, "BlockType=") {
                Some("PLAY") => self.signal(Event::Play { by }),
                Some("ATTACK") => self.signal(Event::Attack { by }),
                _ => {}
            }
        }
        self.blocks.push(by);
    }

    pub fn line(&mut self, line: &str) {
        if let Some((_, s)) = line.split_once("GameState.DebugPrintGame() - PlayerID=") {
            if let Some((seat, name)) = s.trim_end().split_once(", PlayerName=") {
                if let Some(slot) = seat
                    .parse::<usize>()
                    .ok()
                    .and_then(|n| self.names.get_mut(n.wrapping_sub(1)))
                {
                    *slot = (!name.starts_with("UNKNOWN")).then(|| name.to_owned());
                }
            }
            return;
        }
        // GameState logs the same packets when they arrive, often seconds before
        // they are shown. PowerTaskList logs them as the client plays them out,
        // so the companion never spoils an animation.
        let Some((_, body)) = line.split_once("PowerTaskList.DebugPrintPower() - ") else {
            return;
        };
        let s = body.trim();
        if s == "CREATE_GAME" {
            *self = Self {
                serial: self.serial + 1,
                seq: self.seq,
                names: std::mem::take(&mut self.names),
                game_id: 1,
                ..Default::default()
            };
            return;
        }
        if !self.active() {
            return;
        }
        if s.starts_with("tag=") {
            if let (Some(id), Some(key), Some(val)) =
                (self.current, field(s, "tag="), field(s, "value="))
            {
                self.tag(id, key, val, false);
            }
            return;
        }
        self.current = None;
        self.finish_draw();
        if s.starts_with("BLOCK_START") {
            return self.block(s);
        }
        if s.starts_with("BLOCK_END") {
            self.blocks.pop();
            return;
        }
        if let Some(v) = s.strip_prefix("GameEntity EntityID=") {
            if let Ok(id) = v.trim().parse() {
                self.game_id = id;
                self.current = Some(id);
            }
            return;
        }
        if s.starts_with("Player EntityID=") {
            if let (Some(id), Some(seat)) = (
                field(s, "EntityID=").and_then(|v| v.parse().ok()),
                field(s, "PlayerID=").and_then(|v| v.parse().ok()),
            ) {
                self.players.insert(id, seat);
                self.current = Some(id);
            }
            return;
        }
        if let Some(raw) = s
            .strip_prefix("TAG_CHANGE Entity=")
            .or_else(|| s.strip_prefix("HIDE_ENTITY - Entity="))
        {
            let Some((entity, tags)) = raw.rsplit_once(" tag=") else {
                return;
            };
            let Some((tag, rest)) = tags.split_once(" value=") else {
                return;
            };
            let Some(val) = rest.split_ascii_whitespace().next() else {
                return;
            };
            if matches!(tag, "CURRENT_PLAYER" | "PLAYSTATE") {
                if let Some(seat) = self.player(entity) {
                    self.player_tag(seat, tag, val);
                }
                return;
            }
            let id = if entity == "GameEntity" {
                self.game_id
            } else if let Some(id) = entity_id(entity) {
                id
            } else {
                return;
            };
            self.reference(id, entity, None, false);
            self.tag(id, tag, val, true);
            return;
        }
        let Some((head, code)) = s.rsplit_once(" CardID=") else {
            return;
        };
        let change = head.starts_with("CHANGE_ENTITY");
        let Some(raw) = head
            .strip_prefix("FULL_ENTITY - Creating ID=")
            .or_else(|| head.strip_prefix("FULL_ENTITY - Updating "))
            .or_else(|| head.strip_prefix("SHOW_ENTITY - Updating "))
            .or_else(|| head.strip_prefix("CHANGE_ENTITY - Updating "))
        else {
            return;
        };
        let raw = raw.strip_prefix("Entity=").unwrap_or(raw);
        if let Some(id) = entity_id(raw) {
            self.current = Some(id);
            self.reference(id, raw, Some(code.trim()), change);
            self.infer_seat(id);
        }
    }
}
