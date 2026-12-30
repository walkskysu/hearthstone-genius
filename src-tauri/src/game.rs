use serde::Serialize;
use std::collections::{HashMap, VecDeque};
use std::sync::LazyLock;

type Id = u32;
type Seat = u8;

struct Base {
    name: &'static str,
    kind: &'static str,
    attack: Option<i32>,
    health: Option<i32>,
    cost: Option<i32>,
}

static CARDS: LazyLock<HashMap<&str, Base>> = LazyLock::new(|| {
    include_str!("../cards.tsv")
        .lines()
        .filter_map(|row| {
            let mut fields = row.split('\t');
            Some((
                fields.next()?,
                Base {
                    name: fields.next()?,
                    kind: fields.next()?,
                    attack: fields.next().and_then(|s| s.parse().ok()),
                    health: fields.next().and_then(|s| s.parse().ok()),
                    cost: fields.next().and_then(|s| s.parse().ok()),
                },
            ))
        })
        .collect()
});

#[derive(Default)]
struct Entity {
    owner: Seat,
    zone: String,
    pos: u32,
    code: String,
    name: String,
    kind: String,
    cost: Option<i32>,
    attack: Option<i32>,
    health: Option<i32>,
    damage: i32,
    armor: i32,
    taunt: bool,
    shield: bool,
    // Index of the current visit to HAND. Re-entering counts as a new gain.
    gain: Option<usize>,
}

#[derive(Serialize, Clone, Debug)]
pub struct Card {
    pub id: Id,
    pub name: String,
    pub attack: Option<i32>,
    pub hp: Option<i32>,
    pub max: Option<i32>,
    pub armor: i32,
    pub cost: Option<i32>,
    pub taunt: bool,
    pub shield: bool,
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
    fn known(&self) -> bool {
        !self.code.is_empty() || !self.name.is_empty()
    }
    fn label(&self) -> String {
        if let Some(c) = self.base() {
            c.name.to_owned()
        } else if !self.name.is_empty() {
            self.name.clone()
        } else if !self.code.is_empty() {
            self.code.clone()
        } else {
            "未知卡牌".to_owned()
        }
    }
    fn card(&self, id: Id) -> Card {
        let base = self.base();
        let max = self.health.or_else(|| base?.health);
        Card {
            id,
            name: self.label(),
            max,
            hp: max.map(|n| n.saturating_sub(self.damage).max(0)),
            attack: self.attack.or_else(|| base?.attack),
            cost: self.cost.or_else(|| base?.cost),
            armor: self.armor,
            taunt: self.taunt,
            shield: self.shield,
        }
    }
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct Side {
    pub hero: Option<Card>,
    pub minions: Vec<Card>,
}
#[derive(Serialize, Clone, Debug)]
pub struct Hit {
    pub seq: u64,
    pub turn: u32,
    pub owner: Seat,
    pub name: String,
    pub amount: i32,
    pub armor: bool,
    pub board: [Side; 2],
}
#[derive(Serialize, Clone, Debug)]
pub struct Gain {
    pub turn: u32,
    pub name: String,
}
#[derive(Serialize, Clone, Debug)]
pub struct View {
    pub phase: &'static str,
    pub turn: u32,
    pub me: Option<Seat>,
    pub board: [Side; 2],
    pub hand: Vec<Card>,
    pub gains: Vec<Gain>,
    pub hits: Vec<Hit>,
}

#[derive(Default)]
pub struct Game {
    pub serial: u64,
    pub ended: bool,
    turn: u32,
    game_id: Id,
    current: Option<Id>,
    entities: HashMap<Id, Entity>,
    gains: Vec<(Seat, Gain)>,
    hits: VecDeque<Hit>,
    hit_seq: u64,
    me: Option<Seat>,
}

fn field<'a>(s: &'a str, key: &str) -> Option<&'a str> {
    s.split_ascii_whitespace()
        .find_map(|token| token.strip_prefix(key))
        .map(|v| v.trim_end_matches(']'))
}
fn entity_id(s: &str) -> Option<Id> {
    s.parse().ok().or_else(|| field(s, "id=")?.parse().ok())
}

impl Game {
    pub fn active(&self) -> bool {
        self.serial > 0 && !self.ended
    }
    fn board(&self) -> [Side; 2] {
        let mut sides = [Side::default(), Side::default()];
        let mut play: Vec<_> = self
            .entities
            .iter()
            .filter(|(_, e)| e.zone == "PLAY" && matches!(e.owner, 1 | 2))
            .collect();
        play.sort_by_key(|(id, e)| (e.pos, **id));
        for (&id, e) in play {
            let side = &mut sides[usize::from(e.owner - 1)];
            match e.kind() {
                "MINION" => side.minions.push(e.card(id)),
                "HERO" => side.hero = Some(e.card(id)),
                _ => {}
            }
        }
        sides
    }
    pub fn view(&self, override_seat: Option<Seat>) -> View {
        let me = override_seat.or(self.me);
        let mut hand: Vec<_> = self
            .entities
            .iter()
            .filter(|(_, e)| e.zone == "HAND" && Some(e.owner) == me)
            .collect();
        hand.sort_by_key(|(id, e)| (e.pos, **id));
        View {
            phase: if self.ended {
                "ended"
            } else if self.serial == 0 {
                "waiting"
            } else {
                "live"
            },
            turn: self.turn,
            me,
            board: self.board(),
            hand: hand.into_iter().map(|(&id, e)| e.card(id)).collect(),
            gains: self
                .gains
                .iter()
                .rev()
                .filter(|(p, _)| Some(*p) == me)
                .map(|(_, g)| g.clone())
                .collect(),
            hits: self.hits.iter().rev().cloned().collect(),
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
                zone: e.zone.clone(),
                pos: e.pos,
                gain: e.gain,
                ..Default::default()
            };
        }
        if !code.is_empty() && code != e.code && (e.code.is_empty() || card.is_some()) {
            e.code = code.to_owned();
            e.name.clear();
        }
        if !change && e.name.is_empty() {
            if let Some((name, _)) = raw
                .strip_prefix("[entityName=")
                .or_else(|| raw.strip_prefix("[name="))
                .and_then(|s| s.split_once(" id="))
            {
                if !name.starts_with("UNKNOWN") && name != "INVALID" {
                    e.name = name.to_owned();
                }
            }
        }
        if e.owner == 0 {
            e.owner = field(raw, "player=")
                .and_then(|v| v.parse().ok())
                .unwrap_or(0);
        }
        if e.pos == 0 {
            e.pos = field(raw, "zonePos=")
                .and_then(|v| v.parse().ok())
                .unwrap_or(0);
        }
        if e.zone.is_empty() {
            e.zone = field(raw, "zone=").unwrap_or("").to_owned();
        }
    }
    fn track_hand(&mut self, id: Id) {
        let e = self.entities.get_mut(&id).unwrap();
        if e.zone != "HAND" || !matches!(e.owner, 1 | 2) {
            e.gain = None;
            return;
        }
        if let Some(index) = e.gain {
            if self.gains[index].1.name == "未知卡牌" && e.known() {
                self.gains[index].1.name = e.label();
            }
        } else {
            e.gain = Some(self.gains.len());
            self.gains.push((
                e.owner,
                Gain {
                    turn: self.turn,
                    name: e.label(),
                },
            ));
        }
        // A single revealed card can belong to the opponent. Wait for two
        // simultaneously visible cards and lock the inferred seat for this game.
        if self.me.is_none() && e.known() {
            let owner = e.owner;
            if self
                .entities
                .values()
                .filter(|x| x.owner == owner && x.zone == "HAND" && x.known())
                .take(2)
                .count()
                == 2
            {
                self.me = Some(owner);
            }
        }
    }
    fn tag(&mut self, id: Id, tag: &str, val: &str, delta: bool) {
        if id == self.game_id {
            match tag {
                "TURN" => self.turn = val.parse().unwrap_or(self.turn),
                "STATE" if matches!(val, "COMPLETE" | "3") => self.ended = true,
                "STEP" if val == "FINAL_GAMEOVER" => self.ended = true,
                _ => {}
            }
            return;
        }
        let e = self.entities.entry(id).or_default();
        let mut loss = 0;
        match tag {
            "CONTROLLER" => {
                let owner = val.parse().unwrap_or(0);
                if e.owner != owner {
                    e.gain = None;
                }
                e.owner = owner;
            }
            "ZONE" => {
                e.zone = match val {
                    "1" => "PLAY",
                    "2" => "DECK",
                    "3" => "HAND",
                    "4" => "GRAVEYARD",
                    _ => val,
                }
                .to_owned()
            }
            "ZONE_POSITION" => e.pos = val.parse().unwrap_or(0),
            "CARDTYPE" => {
                e.kind = match val {
                    "3" => "HERO",
                    "4" => "MINION",
                    _ => val,
                }
                .to_owned()
            }
            "COST" => e.cost = val.parse().ok(),
            "ATK" => e.attack = val.parse().ok(),
            "HEALTH" => e.health = val.parse().ok(),
            "TAUNT" => e.taunt = val == "1",
            "DIVINE_SHIELD" => e.shield = val == "1",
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
        if delta
            && loss > 0
            && e.zone == "PLAY"
            && matches!(e.kind(), "HERO" | "MINION")
            && matches!(e.owner, 1 | 2)
        {
            let (name, owner) = (e.label(), e.owner);
            self.hit_seq += 1;
            if self.hits.len() >= 100 {
                self.hits.pop_front();
            }
            self.hits.push_back(Hit {
                seq: self.hit_seq,
                turn: self.turn,
                owner,
                name,
                amount: loss,
                armor: tag == "ARMOR",
                board: self.board(),
            });
        }
        self.track_hand(id);
    }

    pub fn line(&mut self, line: &str) {
        // PowerTaskList.DebugPrintPower duplicates GameState packets.
        let Some((_, body)) = line.split_once("GameState.DebugPrintPower() - ") else {
            return;
        };
        let s = body.trim();
        if s == "CREATE_GAME" {
            *self = Self {
                serial: self.serial + 1,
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
        if let Some(v) = s.strip_prefix("GameEntity EntityID=") {
            if let Ok(id) = v.trim().parse() {
                self.game_id = id;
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
            self.track_hand(id);
        }
    }
}
