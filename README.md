# Tetris Battle

## Run

```
npm install
npm run dev      # http://127.0.0.1:5173 (single player and 1v1)
```

## 1v1

1. Both players open the game and choose **1v1 Battle**. Enter your name (required); the browser
   remembers it (`localStorage`), and it shows above your board and in chat.
2. Leave the room code empty for a quick match, or both type the same code, then choose
   **Find match** to go to the 1v1 screen.
3. **Start** becomes available once an opponent is there. Each presses it, and a 3-second
   countdown begins once both have.

To try it alone, open the game in two browser windows.

**Phones and tablets** get on-screen buttons for moving, rotating, soft drop, hard drop and
hold. Held upright, the phone shows one large board, with the opponent's board small beside
it in 1v1. To open the game on a phone on the same Wi-Fi, run `npm run host` and visit
`http://<this PC's IP>:5173`.

**Chat** sits under the opponent's board and works once both players are in the room, before,
during and after a round. Click the box or press **T** (or **Enter** during a round);
**Enter** sends and **Esc** closes it. Your pieces keep falling while you type. An incoming
message plays the countdown sound; clicking the chat or sending plays the cursor sound.

- **Another computer on your network:** run `npm run host` instead, then open
  `http://<this PC's IP>:5173` there. Windows may ask to allow Node through the firewall.
- **Production build:** `npm run serve` (port 8080; set `HOST=0.0.0.0` to accept other machines).

## Rules

- Rounds last 2:00. A warning plays at 1:30.
- Garbage sent: double 1, triple 2, tetris 4, T-spin single/double/triple 2/4/6,
  plus back-to-back and combo bonuses; perfect clear +10. A single sends nothing.
  Your attack cancels incoming garbage first; the cancelled lines still count as sent.
- Each player gets a different piece sequence.
- Topping out with garbage on your board is a K.O.: the garbage rows are removed, your own
  blocks keep their shape (lowered), and you keep playing.
- Topping out with no garbage on your board loses the round immediately.
- At time up, most K.O.s wins; ties go to lines sent; otherwise a draw.

Match timings are in `src/engine/protocol.ts`.

## Fair play

Browsers send only their inputs. The server replays them on its own copy of each game
(`src/engine/sim.ts`), and that copy decides garbage, K.O.s, the board the opponent sees and
the result. A player whose game falls 5 seconds behind the match clock, or runs ahead of it,
loses the round. This stops forged messages and slowed-down games, but not a program that
plays the pieces for someone.

## Develop

```
npm test
npm run typecheck
```
