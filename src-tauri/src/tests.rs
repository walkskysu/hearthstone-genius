use super::{
    game::{Event, Game, View},
    logs::{in_use, logs_in, Tail},
};
use std::{fs, io::Write};

const DEMO: &str = include_str!("../../fixtures/demo.power");

fn packet(game: &mut Game, body: &str) {
    game.line(&format!(
        "D 20:00:00.0000001 PowerTaskList.DebugPrintPower() -     {body}"
    ));
}
/// Replay the demo until the first line that contains `stop`.
fn until(stop: &str) -> Game {
    let mut game = Game::default();
    DEMO.lines()
        .take_while(|l| !l.contains(stop))
        .for_each(|l| game.line(l));
    game
}
fn events(view: &View) -> Vec<Event> {
    view.signals.iter().map(|s| s.event.clone()).collect()
}
fn hit(owner: u8, hero: bool, amount: i32, left: i32, by: Option<u8>) -> Event {
    Event::Hit {
        owner,
        hero,
        amount,
        left: Some(left),
        by,
    }
}

#[test]
fn full_match_tells_who_hurt_whom() {
    let g = until("no such line").view(None, 0);
    assert_eq!((g.phase, g.me, g.winner), ("ended", Some(2), Some(2)));
    assert_eq!(g.active, None);
    assert_eq!(
        events(&g),
        [
            Event::Play { by: 2 },
            Event::Play { by: 1 },
            Event::Attack { by: 1 },
            // GameState logged this one too, and PREDAMAGE twice.
            hit(2, true, 3, 27, Some(1)),
            Event::Play { by: 2 },
            hit(1, true, 5, 30, Some(2)),
            hit(1, true, 1, 29, Some(2)),
            Event::Attack { by: 2 },
            hit(1, false, 2, 0, Some(2)),
            hit(2, false, 3, 0, Some(2)),
        ]
    );
    let game = until("no such line");
    let last = g.signals.last().unwrap().seq;
    assert_eq!(game.view(None, last - 1).signals.len(), 1);
    assert!(game.view(None, last).signals.is_empty());
}

#[test]
fn turns_follow_the_hidden_opponent_name() {
    let g = until("MAIN_READY").view(None, 0);
    assert_eq!((g.phase, g.active), ("live", None), "mulligan is no turn");
    let g = until("value=0 ").view(None, 0);
    assert_eq!(g.active, None, "between turns");
    let g = until("id=10 zone=HAND").view(None, 0);
    assert_eq!((g.turn, g.active), (2, Some(1)));
    let g = until("火球术").view(None, 0);
    assert_eq!((g.turn, g.active), (3, Some(2)));
    assert_eq!(until("火球术").view(Some(1), 0).me, Some(1));
}

#[test]
fn seat_from_readable_hand_without_names() {
    let mut game = Game::default();
    for line in [
        "CREATE_GAME",
        "FULL_ENTITY - Creating ID=6 CardID=CS2_023",
        "tag=CONTROLLER value=1",
        "tag=ZONE value=HAND",
    ] {
        packet(&mut game, line);
    }
    assert_eq!(
        game.view(None, 0).me,
        None,
        "one revealed card is not enough"
    );
    for line in [
        "FULL_ENTITY - Creating ID=7 CardID=CS2_024",
        "tag=CONTROLLER value=1",
        "tag=ZONE value=HAND",
    ] {
        packet(&mut game, line);
    }
    assert_eq!(game.view(None, 0).me, Some(1));
}

#[test]
fn healing_initial_damage_and_nested_sources() {
    let mut game = until("火球术");
    let seen = game.view(None, 0).signals.last().unwrap().seq;
    for line in [
        "TAG_CHANGE Entity=5 tag=DAMAGE value=1",
        "TAG_CHANGE Entity=4 tag=ARMOR value=9",
        "FULL_ENTITY - Updating 12 CardID=CS2_182",
        "tag=CONTROLLER value=1",
        "tag=ZONE value=PLAY",
        "tag=DAMAGE value=2",
    ] {
        packet(&mut game, line);
    }
    assert!(game.view(None, seen).signals.is_empty());
    for line in [
        // Fatigue and similar: nobody to blame.
        "BLOCK_START BlockType=TRIGGER Entity=GameEntity EffectCardId= EffectIndex=-1 Target=0 SubOption=-1",
        "TAG_CHANGE Entity=5 tag=DAMAGE value=2",
        // The innermost known source wins, and nested blocks are not actions.
        "BLOCK_START BlockType=ATTACK Entity=[entityName=x id=12 zone=PLAY zonePos=1 cardId=CS2_182 player=1] EffectCardId= EffectIndex=0 Target=0 SubOption=-1",
        "TAG_CHANGE Entity=5 tag=DAMAGE value=4",
        "BLOCK_END",
        "BLOCK_END",
    ] {
        packet(&mut game, line);
    }
    assert_eq!(
        events(&game.view(None, seen)),
        [hit(2, true, 1, 28, None), hit(2, true, 2, 26, Some(1))]
    );
}

#[test]
fn legendary_draws_on_the_own_turn() {
    let show = |game: &mut Game, id: u32, seat: u8, rarity: &str, zone: &str| {
        let entity = format!("[entityName=UNKNOWN ENTITY [cardType=INVALID] id={id} zone=DECK zonePos=0 cardId= player={seat}]");
        for line in [
            format!("SHOW_ENTITY - Updating Entity={entity} CardID=X_{id}"),
            format!("tag=CONTROLLER value={seat}"),
            format!("tag=ZONE value={zone}"),
            format!("tag=RARITY value={rarity}"),
        ] {
            packet(game, &line);
        }
        packet(game, "BLOCK_END");
    };
    // The opening hand is no surprise.
    let mut game = until("MAIN_READY");
    show(&mut game, 40, 2, "LEGENDARY", "HAND");
    assert!(game.view(None, 0).signals.is_empty());

    let mut game = until("火球术");
    let seen = game.view(None, 0).signals.last().unwrap().seq;
    // The draw for the turn comes before the player can act.
    packet(
        &mut game,
        "TAG_CHANGE Entity=GameEntity tag=STEP value=MAIN_START ",
    );
    show(&mut game, 41, 2, "RARE", "HAND");
    show(&mut game, 42, 1, "LEGENDARY", "HAND");
    show(&mut game, 43, 2, "LEGENDARY", "DECK");
    assert!(game.view(None, seen).signals.is_empty());
    show(&mut game, 44, 2, "LEGENDARY", "HAND");
    // A card seen earlier moves with a single tag.
    packet(
        &mut game,
        "TAG_CHANGE Entity=[entityName=x id=43 zone=DECK zonePos=0 cardId=X_43 player=2] tag=ZONE value=HAND ",
    );
    packet(&mut game, "BLOCK_END");
    assert_eq!(
        events(&game.view(None, seen)),
        [Event::Legendary { by: 2 }, Event::Legendary { by: 2 }]
    );
}

#[test]
fn next_game_starts_clean_and_keeps_counting() {
    let mut game = until("no such line");
    let seen = game.view(None, 0).signals.last().unwrap().seq;
    game.line("D 1 GameState.DebugPrintGame() - PlayerID=1, PlayerName=Didi#1000");
    game.line("D 1 GameState.DebugPrintGame() - PlayerID=2, PlayerName=UNKNOWN HUMAN PLAYER");
    packet(&mut game, "CREATE_GAME");
    let g = game.view(None, 0);
    assert_eq!((g.phase, g.me, g.winner), ("live", Some(1), None));
    assert!(g.signals.is_empty());
    packet(
        &mut game,
        "BLOCK_START BlockType=PLAY Entity=[entityName=x id=9 zone=HAND zonePos=1 cardId= player=1] EffectCardId=",
    );
    assert_eq!(game.view(None, seen).signals.len(), 1);
}

#[test]
fn old_log_content_is_state_but_not_news() {
    let root = std::env::temp_dir().join(format!(
        "genius-test-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    fs::create_dir(&root).unwrap();
    let mut game = Game::default();
    let mut tail = Tail::default();
    assert!(!tail.poll(&root, &mut game).unwrap());
    let session = root.join("Hearthstone_1");
    fs::create_dir(&session).unwrap();
    let path = session.join("Power.log");
    // Split inside a multi-byte character of the third turn's first play.
    let split = DEMO.find("火球术").unwrap() + 1;
    fs::write(&path, &DEMO.as_bytes()[..split]).unwrap();
    tail = Tail::default();
    assert!(tail.poll(&root, &mut game).unwrap());
    let g = game.view(None, 0);
    assert_eq!((g.turn, g.active), (3, Some(2)));
    assert!(g.signals.is_empty());
    fs::OpenOptions::new()
        .append(true)
        .open(&path)
        .unwrap()
        .write_all(&DEMO.as_bytes()[split..])
        .unwrap();
    assert!(tail.poll(&root, &mut game).unwrap());
    let g = game.view(None, 0);
    assert_eq!((g.phase, g.signals.len()), ("ended", 6));
    assert!(!tail.poll(&root, &mut game).unwrap());
    // Truncated and refilled in place.
    fs::write(
        &path,
        b"D 00:00:00 PowerTaskList.DebugPrintPower() -     CREATE_GAME\r\n",
    )
    .unwrap();
    assert!(tail.poll(&root, &mut game).unwrap());
    assert_eq!(game.view(None, 0).phase, "live");
    let second = root.join("Hearthstone_2");
    fs::create_dir(&second).unwrap();
    let next = second.join("Power.log");
    // The new session has many older matches. Split the final CREATE_GAME
    // marker across the first two backward scan blocks.
    let mut large = DEMO.repeat(900);
    assert!(large.len() > 4 * 1024 * 1024);
    let first_line = DEMO.find('\n').unwrap();
    large.extend(std::iter::repeat_n(
        '\n',
        256 * 1024 - DEMO.len() + first_line - 10,
    ));
    fs::write(&next, large).unwrap();
    std::thread::sleep(std::time::Duration::from_millis(1050));
    assert!(tail.poll(&root, &mut game).unwrap());
    let g = game.view(None, 0);
    assert_eq!((g.phase, g.winner), ("ended", Some(2)));
    assert!(g.signals.is_empty());
    assert_eq!(game.serial, 1);
    fs::remove_file(path).unwrap();
    fs::remove_file(next).unwrap();
    fs::remove_dir(session).unwrap();
    fs::remove_dir(second).unwrap();
    fs::remove_dir(root).unwrap();
}

#[test]
fn reconnecting_keeps_the_sides_apart() {
    let mut game = Game::default();
    for name in ["1, PlayerName=UNKNOWN HUMAN PLAYER", "2, PlayerName=你"] {
        game.line(&format!("D 1 GameState.DebugPrintGame() - PlayerID={name}"));
    }
    for body in [
        "CREATE_GAME",
        "GameEntity EntityID=1",
        "tag=STEP value=MAIN_ACTION",
        "tag=TURN value=5",
        "Player EntityID=2 PlayerID=1 GameAccountId=[hi=1 lo=1]",
        "tag=PLAYSTATE value=PLAYING",
        "Player EntityID=3 PlayerID=2 GameAccountId=[hi=1 lo=2]",
        "tag=CURRENT_PLAYER value=1",
    ] {
        packet(&mut game, body);
    }
    let g = game.view(None, 0);
    assert_eq!((g.me, g.turn, g.active), (Some(2), 5, Some(2)));
    packet(
        &mut game,
        "TAG_CHANGE Entity=Didi#1000 tag=CURRENT_PLAYER value=0",
    );
    packet(
        &mut game,
        "TAG_CHANGE Entity=UNKNOWN HUMAN PLAYER tag=CURRENT_PLAYER value=1",
    );
    assert_eq!(game.view(None, 0).active, Some(1));
    packet(
        &mut game,
        "TAG_CHANGE Entity=Didi#1000 tag=CURRENT_PLAYER value=1",
    );
    assert_eq!(game.view(None, 0).active, Some(2));
    packet(
        &mut game,
        "TAG_CHANGE Entity=UNKNOWN HUMAN PLAYER tag=PLAYSTATE value=LOST",
    );
    packet(
        &mut game,
        "TAG_CHANGE Entity=Didi#1000 tag=PLAYSTATE value=WON",
    );
    assert_eq!(game.view(None, 0).winner, Some(2));
}

#[test]
fn finds_the_log_folder() {
    let root = std::env::temp_dir().join(format!("genius-find-{}", std::process::id()));
    let (old, new) = (root.join("old"), root.join("games").join("Hearthstone"));
    let logs = new.join("Logs");
    fs::create_dir_all(old.join("Logs").join("Hearthstone_1")).unwrap();
    // The abandoned install still has a Power.log; the current one does not.
    fs::write(old.join("Logs/Hearthstone_1/Power.log"), "").unwrap();
    fs::create_dir_all(&new).unwrap();
    fs::write(new.join("Hearthstone.exe"), "").unwrap();
    let both = || vec![new.clone(), old.clone(), root.join("missing")];
    assert_eq!(in_use(both()), Some(old.join("Logs")));
    assert!(logs_in(&new).unwrap_err().contains("启动一次"));
    std::thread::sleep(std::time::Duration::from_millis(50));
    let session = logs.join("Hearthstone_2");
    fs::create_dir_all(&session).unwrap();
    assert_eq!(in_use(both()), Some(logs.clone()));
    assert_eq!(in_use(vec![root.join("missing")]), None);

    for pick in [&root.join("games"), &new, &logs, &session] {
        assert_eq!(logs_in(pick).as_ref(), Ok(&logs), "{pick:?}");
    }
    assert!(logs_in(&root).unwrap_err().contains("没有炉石日志"));
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn clicks_reach_the_game_around_the_character() {
    let areas = [[0.2, 0.0, 0.8, 0.5], [0.4, 0.5, 0.6, 1.0]];
    // A window on a monitor left of the primary one.
    let over = |x, y| super::touches(&areas, (x, y), (-700.0, 100.0), (600.0, 680.0));
    assert!(over(-400.0, 200.0) && over(-400.0, 700.0));
    assert!(!over(-690.0, 200.0), "corner of the window");
    assert!(!over(-520.0, 700.0), "beside the feet");
    assert!(!over(-400.0, 90.0) && !over(200.0, 200.0), "outside");
}

/// Statistics of a real log: `HEARTHSTONE_LOGS=... cargo test real_log -- --ignored --nocapture`
#[test]
#[ignore]
fn real_log() {
    let path = std::env::var("HEARTHSTONE_LOGS").unwrap();
    let mut game = Game::default();
    let (mut seen, mut last) = (0, String::new());
    for line in String::from_utf8_lossy(&fs::read(path).unwrap()).lines() {
        game.line(line);
        if !line.contains("PowerTaskList") {
            continue;
        }
        let g = game.view(None, seen);
        for s in &g.signals {
            seen = s.seq;
            println!("{} {}", &line[2..13], serde_json::to_string(s).unwrap());
        }
        let state = format!(
            "{} turn {} me {:?} active {:?} winner {:?}",
            g.phase, g.turn, g.me, g.active, g.winner
        );
        if state != last {
            println!("{} == {state}", &line[2..13]);
            last = state;
        }
    }
}
