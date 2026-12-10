const START_COINS = 500
const DAY = 24 * 60 * 60

const WHEEL_SECTORS = [
  [50, 30],
  [100, 25],
  [150, 18],
  [250, 12],
  [400, 7],
  [600, 4],
  [1000, 1],
  ["luck", 3],
]

const SLOT_SYMBOLS = ["🍒", "🍋", "🔔", "⭐", "7️⃣"]
const RED_NUMBERS = new Set([1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36])
const RANKS = ["2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K", "A"]
const SUITS = ["♠", "♥", "♦", "♣"]

function now() {
  return Math.floor(Date.now() / 1000)
}

function fmtTime(seconds) {
  return `${Math.floor(seconds / 3600)} г ${Math.floor((seconds % 3600) / 60)} хв`
}

function parseBet(arg, coins) {
  if (!arg || !/^\d+$/.test(arg)) {
    return [null, "Напиши ставку числом, наприклад: /slots 50"]
  }

  const bet = Number(arg)
  if (bet <= 0) {
    return [null, "Ставка має бути більшою за 0."]
  }
  if (bet > coins) {
    return [null, `Не вистачає монет. Твій баланс: ${coins} 🪙`]
  }
  return [bet, null]
}

function parseRouletteChoice(word) {
  word = word.toLowerCase()
  if (["червоне", "червоний", "red", "r"].includes(word)) {
    return ["red", null]
  }
  if (["чорне", "чорний", "black", "b"].includes(word)) {
    return ["black", null]
  }
  if (["парне", "even"].includes(word)) {
    return ["even", null]
  }
  if (["непарне", "odd"].includes(word)) {
    return ["odd", null]
  }
  if (/^\d+$/.test(word)) {
    const value = Number(word)
    if (value >= 0 && value <= 36) {
      return ["number", value]
    }
  }
  return null
}

function randomChoice(items) {
  return items[Math.floor(Math.random() * items.length)]
}

function wheelPrize() {
  const roll = Math.random() * 100
  let cumulative = 0

  for (const [prize, weight] of WHEEL_SECTORS) {
    cumulative += weight
    if (roll < cumulative) {
      return prize
    }
  }
  return WHEEL_SECTORS[WHEEL_SECTORS.length - 1][0]
}

function newDeck() {
  const deck = RANKS.flatMap((rank) => SUITS.map((suit) => [rank, suit]))
  for (let i = deck.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[deck[i], deck[j]] = [deck[j], deck[i]]
  }
  return deck
}

function handValue(hand) {
  let total = 0
  let aces = 0

  for (const [rank] of hand) {
    if (["J", "Q", "K"].includes(rank)) {
      total += 10
    } else if (rank === "A") {
      total += 11
      aces += 1
    } else {
      total += Number(rank)
    }
  }

  while (total > 21 && aces > 0) {
    total -= 10
    aces -= 1
  }
  return total
}

function showHand(hand) {
  return hand.map(([rank, suit]) => `${rank}${suit}`).join(" ")
}

function bjTable(game, hideDealer) {
  let dealer
  let dealerPoints

  if (hideDealer) {
    dealer = `${game.dealer[0][0]}${game.dealer[0][1]} 🂠`
    dealerPoints = "?"
  } else {
    dealer = showHand(game.dealer)
    dealerPoints = handValue(game.dealer)
  }

  return (
    `🃏 Блекджек | ставка ${game.bet} 🪙\n\n` +
    `Дилер: ${dealer} (${dealerPoints})\n` +
    `Ти: ${showHand(game.player)} (${handValue(game.player)})`
  )
}

function bjKeyboard() {
  return {
    inline_keyboard: [
      [
        { text: "🃏 Взяти карту", callback_data: "bj_hit" },
        { text: "✋ Досить", callback_data: "bj_stand" },
      ],
    ],
  }
}

async function telegram(env, method, body) {
  if (!env.BOT_TOKEN) {
    throw new Error("BOT_TOKEN is not configured")
  }

  const response = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })

  if (!response.ok) {
    const text = await response.text()
    throw new Error(`Telegram API ${method} failed: ${response.status} ${text}`)
  }

  return response.json()
}

async function sendMessage(env, chatId, text, extra = {}) {
  return telegram(env, "sendMessage", { chat_id: chatId, text, ...extra })
}

async function editMessage(env, chatId, messageId, text, extra = {}) {
  return telegram(env, "editMessageText", {
    chat_id: chatId,
    message_id: messageId,
    text,
    ...extra,
  })
}

async function answerCallback(env, callbackId, text, showAlert = false) {
  return telegram(env, "answerCallbackQuery", {
    callback_query_id: callbackId,
    text,
    show_alert: showAlert,
  })
}

async function getCoins(env, user) {
  const row = await env.DB.prepare("SELECT coins FROM users WHERE id = ?").bind(user.id).first()
  if (!row) {
    await env.DB.prepare(
      "INSERT INTO users (id, name, coins) VALUES (?, ?, ?)",
    ).bind(user.id, user.full_name || user.first_name || "", START_COINS).run()
    return START_COINS
  }

  await env.DB.prepare("UPDATE users SET name = ? WHERE id = ?")
    .bind(user.full_name || user.first_name || "", user.id)
    .run()
  return row.coins
}

async function coinsOf(env, userId) {
  const row = await env.DB.prepare("SELECT coins FROM users WHERE id = ?").bind(userId).first()
  return row ? row.coins : 0
}

async function addCoins(env, userId, delta) {
  await env.DB.prepare("UPDATE users SET coins = coins + ? WHERE id = ?")
    .bind(delta, userId)
    .run()
}

async function luckLeft(env, userId) {
  const row = await env.DB.prepare("SELECT luck_until FROM users WHERE id = ?")
    .bind(userId)
    .first()
  return row ? Math.max(0, row.luck_until - now()) : 0
}

async function withLuck(env, userId, profit) {
  if (profit > 0 && (await luckLeft(env, userId)) > 0) {
    return [profit * 2, "\n✨ Удача х2: виграш подвоєно!"]
  }
  return [profit, ""]
}

async function getGame(env, userId) {
  const row = await env.DB.prepare("SELECT game_json FROM blackjack_games WHERE user_id = ?")
    .bind(userId)
    .first()
  return row ? JSON.parse(row.game_json) : null
}

async function saveGame(env, userId, game) {
  await env.DB.prepare(
    "INSERT INTO blackjack_games (user_id, game_json) VALUES (?, ?) " +
      "ON CONFLICT(user_id) DO UPDATE SET game_json = excluded.game_json",
  ).bind(userId, JSON.stringify(game)).run()
}

async function finishBlackjack(env, userId, natural = false) {
  const game = await getGame(env, userId)
  if (!game) {
    return null
  }

  const { bet, player, dealer, deck } = game
  const playerValue = handValue(player)

  if (!natural && playerValue <= 21) {
    while (handValue(dealer) < 17) {
      dealer.push(deck.pop())
    }
  }

  const dealerValue = handValue(dealer)
  let profit
  let result
  let note = ""

  if (playerValue > 21) {
    profit = -bet
    result = "💥 Перебір! Ти програв"
  } else if (natural && dealerValue !== 21) {
    ;[profit, note] = await withLuck(env, userId, Math.floor((bet * 3) / 2))
    result = `🎉 БЛЕКДЖЕК! +${profit}`
  } else if (dealerValue > 21) {
    ;[profit, note] = await withLuck(env, userId, bet)
    result = `🎉 У дилера перебір! +${profit}`
  } else if (playerValue > dealerValue) {
    ;[profit, note] = await withLuck(env, userId, bet)
    result = `🎉 Ти виграв! +${profit}`
  } else if (playerValue === dealerValue) {
    profit = 0
    result = "😐 Нічия - ставка повернута"
  } else {
    profit = -bet
    result = "😢 Дилер виграв"
  }

  const statements = [
    env.DB.prepare("DELETE FROM blackjack_games WHERE user_id = ?").bind(userId),
  ]
  if (profit >= 0) {
    statements.push(
      env.DB.prepare("UPDATE users SET coins = coins + ? WHERE id = ?")
        .bind(bet + profit, userId),
    )
  }
  await env.DB.batch(statements)

  return (
    `${bjTable(game, false)}\n\n${result}${note}\n` +
    `Баланс: ${await coinsOf(env, userId)} 🪙`
  )
}

async function cmdStart(env, message) {
  const coins = await getCoins(env, message.from)
  await sendMessage(
    env,
    message.chat.id,
    `Привіт, ${message.from.first_name}! 🎰\n` +
      `Це міні-казино на віртуальних монетах. Твій баланс: ${coins} 🪙\n\n` +
      "/wheel - колесо фортуни (раз на 24 год)\n" +
      "/blackjack <ставка> - блекджек\n" +
      "/roulette <ставка> <червоне|чорне|парне|непарне|число> - рулетка\n" +
      "/slots <ставка> - слоти\n" +
      "/coinflip <ставка> <орел|решка> - орел чи решка\n" +
      "/balance - баланс\n" +
      "/top - найбагатші гравці",
  )
}

async function cmdBalance(env, message) {
  const coins = await getCoins(env, message.from)
  let text = `💰 Баланс: ${coins} 🪙`
  const left = await luckLeft(env, message.from.id)
  if (left > 0) {
    text += `\n✨ Удача х2 діє ще ${fmtTime(left)}`
  }
  await sendMessage(env, message.chat.id, text)
}

async function cmdTop(env, message) {
  const { results } = await env.DB.prepare(
    "SELECT name, coins FROM users ORDER BY coins DESC LIMIT 10",
  ).all()

  if (results.length === 0) {
    await sendMessage(env, message.chat.id, "Поки що немає гравців.")
    return
  }

  const lines = results.map(
    (row, index) => `${index + 1}. ${row.name} - ${row.coins} 🪙`,
  )
  await sendMessage(env, message.chat.id, `🏆 Найбагатші гравці:\n${lines.join("\n")}`)
}

async function cmdWheel(env, message) {
  await getCoins(env, message.from)
  const userId = message.from.id
  const row = await env.DB.prepare("SELECT last_spin FROM users WHERE id = ?")
    .bind(userId)
    .first()
  const currentTime = now()

  if (currentTime - row.last_spin < DAY) {
    await sendMessage(
      env,
      message.chat.id,
      `⏳ Ти вже крутив колесо. Наступна спроба через ${fmtTime(DAY - (currentTime - row.last_spin))}.`,
    )
    return
  }

  const prize = wheelPrize()
  await env.DB.prepare("UPDATE users SET last_spin = ? WHERE id = ?")
    .bind(currentTime, userId)
    .run()

  if (prize === "luck") {
    await env.DB.prepare("UPDATE users SET luck_until = ? WHERE id = ?")
      .bind(currentTime + DAY, userId)
      .run()
    await sendMessage(
      env,
      message.chat.id,
      "🌟🌟🌟 НАЙРІДКІСНІШИЙ СЕКТОР! 🌟🌟🌟\n" +
        "✨ Удача х2 на 24 години!\n" +
        "Усі твої виграші в іграх будуть подвоєні.",
    )
  } else {
    await addCoins(env, userId, prize)
    await sendMessage(
      env,
      message.chat.id,
      `🎡 Випало: ${prize} 🪙\nБаланс: ${await coinsOf(env, userId)} 🪙`,
    )
  }
}

async function cmdCoinflip(env, message, args) {
  const coins = await getCoins(env, message.from)
  if (args.length !== 2) {
    await sendMessage(
      env,
      message.chat.id,
      "Формат: /coinflip <ставка> <орел|решка>\nПриклад: /coinflip 50 орел",
    )
    return
  }

  const [bet, error] = parseBet(args[0], coins)
  if (error) {
    await sendMessage(env, message.chat.id, error)
    return
  }

  const choice = args[1].toLowerCase()
  if (!["орел", "решка"].includes(choice)) {
    await sendMessage(env, message.chat.id, "Вибери: орел або решка.")
    return
  }

  const result = Math.random() < 0.5 ? "орел" : "решка"
  const userId = message.from.id

  if (choice === result) {
    const [profit, note] = await withLuck(env, userId, bet)
    await addCoins(env, userId, profit)
    await sendMessage(
      env,
      message.chat.id,
      `🪙 Випав ${result}!\n🎉 Виграш! +${profit}${note}\nБаланс: ${await coinsOf(env, userId)}`,
    )
  } else {
    await addCoins(env, userId, -bet)
    await sendMessage(
      env,
      message.chat.id,
      `🪙 Випав ${result}!\n💥 Програш! -${bet}\nБаланс: ${await coinsOf(env, userId)}`,
    )
  }
}

async function cmdSlots(env, message, args) {
  const coins = await getCoins(env, message.from)
  const [bet, error] = parseBet(args[0], coins)
  if (error) {
    await sendMessage(env, message.chat.id, error)
    return
  }

  const reels = [randomChoice(SLOT_SYMBOLS), randomChoice(SLOT_SYMBOLS), randomChoice(SLOT_SYMBOLS)]
  const unique = new Set(reels).size
  let delta
  let text
  let note = ""

  if (unique === 1) {
    ;[delta, note] = await withLuck(env, message.from.id, bet * 9)
    text = `🎉 ДЖЕКПОТ! х10 (+${delta})`
  } else if (unique === 2) {
    delta = 0
    text = "😐 Дві однакові - ставка повернута"
  } else {
    delta = -bet
    text = `😢 Програш -${bet}`
  }

  await addCoins(env, message.from.id, delta)
  await sendMessage(
    env,
    message.chat.id,
    `${reels.join(" ")}\n${text}${note}\nБаланс: ${await coinsOf(env, message.from.id)} 🪙`,
  )
}

async function cmdRoulette(env, message, args) {
  const coins = await getCoins(env, message.from)
  if (args.length !== 2) {
    await sendMessage(
      env,
      message.chat.id,
      "Формат: /roulette <ставка> <на що>\n" +
        "Приклади:\n/roulette 50 червоне\n/roulette 50 парне\n/roulette 20 17 (число 0-36)",
    )
    return
  }

  const [bet, error] = parseBet(args[0], coins)
  if (error) {
    await sendMessage(env, message.chat.id, error)
    return
  }

  const choice = parseRouletteChoice(args[1])
  if (!choice) {
    await sendMessage(env, message.chat.id, "Став на: червоне, чорне, парне, непарне або число 0-36.")
    return
  }

  const number = Math.floor(Math.random() * 37)
  let color
  if (number === 0) {
    color = "🟢"
  } else if (RED_NUMBERS.has(number)) {
    color = "🔴"
  } else {
    color = "⚫"
  }

  const [kind, value] = choice
  let win
  let multiplier
  if (kind === "red") {
    win = RED_NUMBERS.has(number)
    multiplier = 1
  } else if (kind === "black") {
    win = number !== 0 && !RED_NUMBERS.has(number)
    multiplier = 1
  } else if (kind === "even") {
    win = number !== 0 && number % 2 === 0
    multiplier = 1
  } else if (kind === "odd") {
    win = number % 2 === 1
    multiplier = 1
  } else {
    win = number === value
    multiplier = 35
  }

  const spin = `🎡 Випало: ${color} ${number}\n`
  if (win) {
    const [profit, note] = await withLuck(env, message.from.id, bet * multiplier)
    await addCoins(env, message.from.id, profit)
    await sendMessage(
      env,
      message.chat.id,
      `${spin}🎉 Виграш! +${profit}${note}\nБаланс: ${await coinsOf(env, message.from.id)} 🪙`,
    )
  } else {
    await addCoins(env, message.from.id, -bet)
    await sendMessage(
      env,
      message.chat.id,
      `${spin}😢 Програш -${bet}\nБаланс: ${await coinsOf(env, message.from.id)} 🪙`,
    )
  }
}

async function cmdBlackjack(env, message, args) {
  const coins = await getCoins(env, message.from)
  const userId = message.from.id
  if (await getGame(env, userId)) {
    await sendMessage(env, message.chat.id, "У тебе вже є гра! Заверши її кнопками.")
    return
  }

  const [bet, error] = parseBet(args[0], coins)
  if (error) {
    await sendMessage(env, message.chat.id, error)
    return
  }

  await addCoins(env, userId, -bet)
  const deck = newDeck()
  const game = {
    bet,
    deck,
    player: [deck.pop(), deck.pop()],
    dealer: [deck.pop(), deck.pop()],
  }
  await saveGame(env, userId, game)

  if (handValue(game.player) === 21) {
    await sendMessage(env, message.chat.id, await finishBlackjack(env, userId, true))
    return
  }

  await sendMessage(env, message.chat.id, bjTable(game, true), {
    reply_markup: bjKeyboard(),
  })
}

async function handleCommand(env, message, command, args) {
  switch (command) {
    case "/start":
      await cmdStart(env, message)
      break
    case "/balance":
      await cmdBalance(env, message)
      break
    case "/top":
      await cmdTop(env, message)
      break
    case "/wheel":
    case "/daily":
      await cmdWheel(env, message)
      break
    case "/coinflip":
      await cmdCoinflip(env, message, args)
      break
    case "/slots":
      await cmdSlots(env, message, args)
      break
    case "/roulette":
      await cmdRoulette(env, message, args)
      break
    case "/blackjack":
      await cmdBlackjack(env, message, args)
      break
  }
}

async function handleCallback(env, callbackQuery) {
  const userId = callbackQuery.from.id
  const game = await getGame(env, userId)
  if (!game) {
    await answerCallback(env, callbackQuery.id, "Ця гра вже завершена або вона не твоя.", true)
    return
  }

  const message = callbackQuery.message
  if (!message) {
    await answerCallback(env, callbackQuery.id, "Ця гра недоступна.", true)
    return
  }

  if (callbackQuery.data === "bj_hit") {
    game.player.push(game.deck.pop())
    if (handValue(game.player) < 21) {
      await saveGame(env, userId, game)
      await editMessage(env, message.chat.id, message.message_id, bjTable(game, true), {
        reply_markup: bjKeyboard(),
      })
      await answerCallback(env, callbackQuery.id, "")
      return
    }
  }

  const text = await finishBlackjack(env, userId)
  await editMessage(env, message.chat.id, message.message_id, text)
  await answerCallback(env, callbackQuery.id, "")
}

async function handleUpdate(env, update) {
  if (update.message?.text) {
    const pieces = update.message.text.trim().split(/\s+/)
    const command = pieces.shift().split("@")[0].toLowerCase()
    await handleCommand(env, update.message, command, pieces)
  } else if (update.callback_query) {
    await handleCallback(env, update.callback_query)
  }
}

export default {
  async fetch(request, env) {
    if (request.method !== "POST") {
      return new Response("Method not allowed", { status: 405 })
    }

    try {
      const update = await request.json()
      await handleUpdate(env, update)
      return new Response("OK")
    } catch (error) {
      console.error(error)
      return new Response("Internal Server Error", { status: 500 })
    }
  },
}
