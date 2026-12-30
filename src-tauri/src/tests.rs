use super::{game::Game, logs::Tail};
use std::{fs, io::Write};

fn packet(game: &mut Game, body: &str) {
    game.line(&format!(
        "D 20:00:00.0000001 GameState.DebugPrintPower() -     {body}"
    ));
}
fn replay() -> Game {
    let mut game = Game::default();
    for line in include_str!("../../fixtures/demo.power").lines() {
        game.line(line);
    }
    game
}
#[test]
fn hand_order_and_seats() {
    let g = super::demo();
    assert_eq!(g.me, Some(2));
    assert_eq!(
        g.hand.iter().map(|c| c.name.as_str()).collect::<Vec<_>>(),
        ["奥术智慧", "寒冰箭", "火球术"]
    );
    assert_eq!(g.gains.len(), 5);
    assert_eq!(g.gains[0].name, "冰风雪人");
    assert_eq!(g.board[0].minions[0].name, "冰风雪人");
    assert_eq!(g.board[0].minions[1].hp, Some(1));
    assert_eq!(g.board[1].minions[0].hp, Some(2));
    assert_eq!(g.board[1].hero.as_ref().unwrap().hp, Some(24));
    let override_view = replay().view(Some(1));
    assert_eq!(override_view.hand.len(), 1);
    assert_eq!(override_view.hand[0].name, "未知卡牌");
}

#[test]
fn snapshots_preserve_both_sides_and_separate_armor() {
    let mut game = replay();
    let g = game.view(None);
    assert_eq!(g.hits.len(), 7);
    let first = g.hits.last().unwrap();
    assert_eq!(first.owner, 2);
    assert_eq!(first.board[1].hero.as_ref().unwrap().hp, Some(27));
    assert_eq!(first.board[0].minions.len(), 1);
    assert_eq!(first.board[0].hero.as_ref().unwrap().armor, 5);
    assert_eq!((g.hits[1].armor, g.hits[1].amount), (true, 3));
    assert_eq!((g.hits[0].armor, g.hits[0].amount), (false, 4));
    packet(&mut game, "TAG_CHANGE Entity=4 tag=DAMAGE value=1");
    packet(&mut game, "TAG_CHANGE Entity=4 tag=ARMOR value=7");
    packet(&mut game, "TAG_CHANGE Entity=4 tag=DAMAGE value=1");
    game.line(
        "D 00:00:00.123 PowerTaskList.DebugPrintPower() - TAG_CHANGE Entity=4 tag=DAMAGE value=10",
    );
    let after = game.view(None);
    assert_eq!(after.hits.len(), 7);
    assert_eq!(after.board[0].hero.as_ref().unwrap().hp, Some(29));
}

#[test]
fn hand_return_transform_and_death() {
    let mut game = replay();
    packet(&mut game, "TAG_CHANGE Entity=9 tag=ZONE value=HAND");
    packet(&mut game, "TAG_CHANGE Entity=9 tag=ZONE value=HAND");
    packet(
        &mut game,
        "CHANGE_ENTITY - Updating Entity=9 CardID=CS2_029",
    );
    packet(&mut game, "TAG_CHANGE Entity=10 tag=ZONE value=GRAVEYARD");
    packet(&mut game, "TAG_CHANGE Entity=13 tag=ATK value=7");
    packet(&mut game, "TAG_CHANGE Entity=13 tag=HEALTH value=8");
    packet(&mut game, "TAG_CHANGE Entity=13 tag=DIVINE_SHIELD value=1");
    let g = game.view(None);
    assert_eq!(g.gains.len(), 6);
    assert_eq!(g.gains[0].name, "淡水鳄");
    assert_eq!(g.hand.iter().find(|c| c.id == 9).unwrap().name, "火球术");
    assert_eq!(g.board[0].minions.len(), 1);
    let unit = &g.board[1].minions[0];
    assert_eq!(
        (unit.attack, unit.hp, unit.shield),
        (Some(7), Some(8), true)
    );
}

#[test]
fn end_and_next_game() {
    let mut game = replay();
    packet(
        &mut game,
        "TAG_CHANGE Entity=GameEntity tag=STATE value=COMPLETE",
    );
    assert_eq!(game.view(None).phase, "ended");
    packet(&mut game, "CREATE_GAME");
    let g = game.view(None);
    assert_eq!(g.phase, "live");
    assert!(g.me.is_none() && g.hand.is_empty() && g.hits.is_empty() && g.gains.is_empty());
    assert!(g.board[0].minions.is_empty() && g.board[1].hero.is_none());
}

#[test]
fn delayed_reveal_and_initial_damage() {
    let mut game = Game::default();
    for line in [
        "CREATE_GAME",
        "FULL_ENTITY - Creating ID=7 CardID=",
        "tag=CONTROLLER value=1",
        "tag=ZONE value=HAND",
        "SHOW_ENTITY - Updating Entity=[entityName=UNKNOWN ENTITY [cardType=INVALID] id=7 zone=HAND zonePos=1 cardId= player=1] CardID=FUTURE_7",
        "tag=CARDTYPE value=MINION",
        "TAG_CHANGE Entity=[entityName=未知新随从 id=7 zone=HAND zonePos=1 cardId=FUTURE_7 player=1] tag=ZONE value=PLAY",
        "FULL_ENTITY - Updating 7 CardID=FUTURE_7",
        "tag=HEALTH value=5","tag=DAMAGE value=2",
    ]{packet(&mut game,line);}
    let g = game.view(Some(1));
    assert!(g.hits.is_empty());
    assert_eq!(g.board[0].minions[0].name, "未知新随从");
    assert_eq!(g.board[0].minions[0].hp, Some(3));
    assert_eq!(g.gains.len(), 1);
}

#[test]
fn incremental_utf8_truncation_and_rotation() {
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
    let content = include_str!("../../fixtures/demo.power");
    let split = content.find("淡水鳄").unwrap() + 1;
    fs::write(&path, &content.as_bytes()[..split]).unwrap();
    tail = Tail::default();
    assert!(tail.poll(&root, &mut game).unwrap());
    assert_eq!(game.view(None).hand.len(), 3);
    fs::OpenOptions::new()
        .append(true)
        .open(&path)
        .unwrap()
        .write_all(&content.as_bytes()[split..])
        .unwrap();
    assert!(tail.poll(&root, &mut game).unwrap());
    assert_eq!(game.view(None).hits.len(), 7);
    assert!(!tail.poll(&root, &mut game).unwrap());
    fs::write(
        &path,
        b"D 00:00:00 GameState.DebugPrintPower() - CREATE_GAME\r\n",
    )
    .unwrap();
    assert!(tail.poll(&root, &mut game).unwrap());
    assert!(game.view(None).hits.is_empty());
    let second = root.join("Hearthstone_2");
    fs::create_dir(&second).unwrap();
    let next = second.join("Power.log");
    // The new session has many older matches. Split the final CREATE_GAME
    // marker across the first two backward scan blocks.
    let mut large = content.repeat(1100);
    large.extend(std::iter::repeat_n('\n', 256 * 1024 - content.len() + 30));
    fs::write(&next, large).unwrap();
    std::thread::sleep(std::time::Duration::from_millis(1050));
    assert!(tail.poll(&root, &mut game).unwrap());
    assert_eq!(game.view(None).hits.len(), 7);
    assert_eq!(game.serial, 1);
    fs::remove_file(path).unwrap();
    fs::remove_file(next).unwrap();
    fs::remove_dir(session).unwrap();
    fs::remove_dir(second).unwrap();
    fs::remove_dir(root).unwrap();
}
