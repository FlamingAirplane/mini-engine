# How to use Mini Engine

A short guide to building a small 3D scene or game in your browser, with a mouse or a phone. No coding is needed to get started.

## 1. Open the editor

1. **On a web host:** upload the whole `mini-engine` folder to any web host that can show plain files (no database or server program is needed) and open its address. It sends you straight to the editor.
2. **On your own computer:** double-clicking `index.html` only shows a page that says the same as this step. Start a small local web server inside the folder instead:

   ```sh
   python3 -m http.server 8000
   ```

   Then open `http://localhost:8000/` in a recent browser.
3. On an empty scene you see **Floor and sun** and **Open an example**; on a computer the things you can add are shown there too, large. Tap or click **Floor and sun** for a quick starter stage.

### Where things are (computer)

- **Top bar:** **File**, the scene's name, **Add**, **Undo** and **Redo**, **Play**, **Quality**, **Window** and **?**.
- **Right side:** the **Objects** list at the top, and under it the settings in the tabs **Details** (the picked object), **Scene**, **Script**, **Blocks** and **Animation**.
- **Below the 3D view:** **Files**, and the **Console** with what the scripts said and what went wrong.
- **The line between them:** drag it up or down to give one more room. With the keyboard, `Tab` to it and press the up or down arrow. A double-click puts it back.
- On a phone the panels open one at a time from the bar at the bottom.

### Arrange the panels (computer)

The places above are only where the panels start. Put them where you like; the browser remembers it.

- **Move:** drag a panel's tab to the left, to the top or bottom of the right side, or below the 3D view. Or right-click the tab and pick the place. With the keyboard, `Tab` to the tab and press `Alt+Shift` with an arrow.
- **The Objects list** has no tab while it stands alone: press **Window**, then **⋯** beside **Objects**.
- **Close and bring back:** press **Window** and click a panel's name. Closing deletes nothing from your scene.
- **Width of a side:** drag its edge next to the 3D view, or `Tab` to the edge and press the left or right arrow. A double-click puts it back.
- **Height of the bottom panel:** drag its top edge, or `Tab` to the edge and press the up or down arrow. A double-click puts it back.
- **Start over:** **Window**, then **Reset layout**.

A panel you move stays as it was: what you typed in it is still there, and there is nothing to undo.

## 2. Look around

- **Mouse:** drag to turn the view, drag with the right button to slide, roll the wheel to zoom.
- **Phone:** one finger turns the view, two fingers slide and zoom.
- **Jump to an object:** press **F** to focus on the selected object, or **Home** to see everything again. In a scene that plays inside a room, **Home** brings you back into the room.
- **Opening a scene:** you start where its game starts, so you see what a player sees first.
- **Undo / Redo:** use the arrow buttons in the top bar (or `Ctrl+Z` / `Ctrl+Shift+Z`).

## 3. Place an object

1. Find **Add**: on a computer it is the **Add** button in the top bar; on a phone, tap **Add** in the bottom bar.
   - **Find it by name:** type in **Find what to add**, then press `Enter` to add the first match. Unreal's names work too, such as **Sphere** or **Point light**. `Esc` closes the box.
   - **Phone:** a panel is sometimes open already: **Add** on an empty scene, and **Edit** right after you add something. Tapping the button of an open panel closes it, so tap only when you do not see the panel.
2. Choose a shape such as **Cube**, **Ball**, **Flat**, **Cylinder**, **Cone** or **Ring**. You can also add a light (**Lamp**, **Spotlight**, **Sun**, **Soft fill**) or a **Group** to keep objects together.
3. To pick an object later, click or tap it in the 3D view, or choose it in the **Objects** list at the top right (on a phone: tap **Objects** in the bottom bar). Click a grouped object again to pick one part inside it.

## 4. Move, turn, size and colour it

1. Select the object in the 3D view or in the **Objects** list.
2. **Mouse handles:** the move handles (coloured arrows) show as soon as you pick an object. Drag one to move it. Press **E** for the turn handles, **R** for the size handles and **W** for the move handles again. **Q** hides them. Changed your mind while dragging? Press **Esc** before you let go, and the object goes back.
   - **Even steps:** the magnet button (**Snap to steps**) above the 3D view starts off, so objects move freely and land on numbers like 2.275. Press it to move, turn and size in even steps. The list next to it says **Off** or the size of the step (`5 cm` to `1 m`); choosing a step there also switches the magnet on.
   - **On a phone:** choose the **Snap step** in the **Scene** tab, under **Editor view**.
3. **Keyboard nudges:** click the object in the 3D view first. (After a click in the **Objects** list, the arrow keys go through the list instead.) Then the arrow keys nudge the object, `Page Up` and `Page Down` lift and lower it, and **End** drops it onto whatever is below it (**Put on floor**).
4. **Fine control and colour (mouse and phone):** open the **Details** tab (labelled **Edit** on a phone).
   - Under **Place and size**, edit position, rotation or size directly.
   - **Shape** holds the built-in shape and the two shadow ticks. **Material** says what it is made of (section 4a).
   - Use **Duplicate**, **Put on floor** or **Delete** near the top of the panel when you need them.

## 4a. The material of one object

Open the **Details** tab (**Edit** on a phone) and look under **Material**. If the object has no colour yet, press **Add a colour** first.

1. **Ready materials** picks a wood, fabric, metal, stone, plaster, plastic or glass look in one click. Metal stays dark until the scene has **Ready surroundings** to mirror (section 14).
2. The small picture at the top shows the material on a **Ball**, **Cube**, **Flat** shape or **Cylinder**. This changes only the preview.
3. **Colour:** the colour, and a picture for it.
4. **Surface:** **Roughness** (0 is a mirror, 1 is matte), **Metal**, and **Bumps** (a normal picture that fakes small slopes).
5. **Glow:** the glow colour and a glow picture. A glow picture added while the glow is black turns it white, so that you see it.
6. **Advanced** (closed at first): **Solidness**, **Glass** and how much it bends light, **Lacquer** (a shiny coat), **Shade in corners**, **Repeat** and **Shift** of the pictures, and **Seen from both sides**.

A surface with **Solidness** at 0 is invisible: it is not drawn, but it can still be clicked in Play and in an exported game, and it still casts its shadow. So a hidden switch still works.

Each picture has **Choose** (a file from your device) and **Remove**; the list beside them holds pictures already in the scene. The strength of a picture shows once the picture is there. The same file added twice is stored once.

**Reset arrow:** next to a setting that differs from its usual value, an arrow puts it back. **Undo** takes that back too. Rest the mouse on a setting to read what it does and what Unreal calls it.

### Find a setting

At the top of **Details** and **Scene** there is a box called **Find a setting**. Type part of a name, ours or Unreal's (for example **glow** or **Emissive**). Only matching settings stay, and their sections open. Empty the box (or press `Esc`) and the panel is as it was before.

## 4b. Pick several: line up, space evenly, measure

1. **Pick several:** in the **Objects** list, hold **Ctrl** (on a Mac, **Cmd**) and click the objects, or press **Pick several** and tap them; the picked ones get a highlighted edge. Click one again to unpick it, **Clear** to unpick all, and **Esc** to unpick and deselect.
2. **Line up:** with two or more picked, the bar under the search box has **Line up X**, **Y** and **Z**. **Details** has the full choice: the axis, and whether they line up **by the middle**, **the low edge** or **the high edge**.
3. **Space evenly:** with three or more picked, press **Space evenly**, or use **Details** to choose the axis and whether the **same step between their middles** or the **same empty space between them** is even. The first and the last stay where they are.
4. **Measure:** press **Measure** with one or two picked to read, in the line at the bottom, the size of one object or the distance between two.
5. A pick inside another pick is skipped: pick whole objects (chairs, not their legs).

Each lining-up and spacing is one step of **Undo**. On the command line, `align`, `distribute` and `measure` do the same.

## 5. Add a script from a template

1. Select the object you want to move or react.
2. Open the **Script** tab.
3. Under **Start from a ready-made script**, pick a starter (for example **Spin**, **Bob up and down**, **Move with keys or stick**, or **Open a door on click**) and read the short line explaining what it does.
4. Press **Add this script** (or **Start with an empty script** to write your own).
5. To make it faster or slower, change a number near the top of the box. In `speed = 90;` change only the number before the semicolon (`;`) and leave everything else as it is. The words after `//` are only a note for you.
   - **Made a mistake?** In the script box each `Ctrl+Z` takes back one step. Press it again to go back further.
   - A long line goes on in the next row. It is still one line, with one line number.
   - **How a script is built:** a script is a class: a plan that says what an object knows and can do. Each object gets its own copy. Inside it, `this` means that copy, so `this.speed` is this object's own speed.
   - **Tab** moves to the next button instead of trapping your keyboard.
   - Your typing counts as one Undo step once you leave the box.
   - If the script has a problem, a box shows the message and a **Go to line …** button. You do not have to press Play to find typing mistakes.
   - **Messages from scripts**, at the bottom of the same tab, keeps what went wrong during Play. It also warns you when the engine will never use a part of your script, for example because its name is misspelled.
   - Switch **Script is on** off to pause a script without deleting it, or press **Remove script from this object** to detach it.
   - If several objects share the same script, the panel warns you that editing changes all of them and offers **Give this object its own copy**.
   - To add a second script to the same object, open **Add another script** and pick one. They run in the order shown.
   - **A script with settings** (it says so in its text: `this.settings.…`) also shows its numbers in the **Details** tab, under **Settings of …**. Change one there and only this object gets the new value; the reset arrow puts the script's own value back.

### Ready-made behaviours (no typing)

In the **Details** tab, under **Ready-made behaviours**, one press puts a whole way of moving on the object: **Patrol** (walks to and fro), **Chase when seen**, **Collect** (a pickup), **Hurt on touch**, **Health** and **Effect when clicked**. Its numbers, such as speed or points, are under its **Settings of …** section. This waits until you press **Stop**.

### Breakpoints (stop and inspect a script)

Under **Script** (or **Blocks**), the **Breakpoints** box lets you pause the game at a chosen step.

1. Set stops before you press Play: in **Blocks** press **Stop at …**, or in **Script** type a line number in **Stop on line** and press **Stop on this line**.
2. Press **Play**. When the game reaches that step, it pauses and shows the values there. Press **Continue** to go on, or **Remove** to clear a stop once you press **Stop**.

**Autocomplete and find:** in **Script**, type two or more letters to see matching names (for example `this.entity.`); use the arrow keys, then Enter or Tab, to insert one, or tap it on a phone. Press Escape to close the list. Press **Find in script** (or Ctrl+F) to search the code; Enter goes to the next match, Shift+Enter to the previous, and Escape closes the bar.

### Visual scripts (made of blocks)

A visual script is built from blocks joined by wires, instead of typed text. A block is one small step, such as **Clicked** or **Move**. You build it in **Blocks**: on a computer that is a tab, on a phone tap **Blocks** in the bottom bar.

### Make a door that opens on a click

No typing of code. Start from an empty scene.

1. Press **Floor and sun**.
2. Add a **Cube**. This will be the door. (On a phone the **Add** panel is still open: just tap **Cube**.)
3. Open the **Details** tab. On a phone the **Edit** panel has opened by itself; if you closed it, tap **Edit**. Under **Place and size**, untick **Keep the shape when resizing**. In **Size (times)** set **Y** to `2` and **Z** to `0.2`. Then press **Put on floor**.
4. Open **Blocks** and press **Visual script**. A block called **Clicked** appears.
5. Add a **Move** block, joined to it:
   - **Computer:** drag from the small square beside **next** on **Clicked** to an empty place. A list opens. Pick **Move**.
   - **Phone:** tap **Clicked**. In the bar below, tap **next**, then **New block**, then **Move**.
6. **Move** says how far, in metres: **by** `0`, `1`, `0` means 1 up. Change the middle number (up) to `2`. On a computer, type it in the block and press `Enter`. On a phone, tap **Move** and type it in the bar below.
7. Press **Play** and click (or tap) the door. It jumps straight up out of the way. Press **Stop** and it is back.

A second click moves it up again. For a door that swings open and shut, open **File** and pick the example **Blocks: door**.

To make the door slide smoothly instead, use a **Glide** block in place of **Move**: in **Blocks** press **+ Block** and pick **Glide**. Leave **change** on `move` and **how** on `by`, and set **metres (move)** to `1.2`, `0`, `0` to slide it sideways over 1 second. **Glide** can also turn, scale, recolour or fade an object, and **wait until done** holds the next block until it arrives. Pause holds it too.

### Working with blocks

| To do this | Computer | Phone |
|---|---|---|
| Move the view, zoom | drag the empty area, wheel | one finger, pinch with two |
| Add a block anywhere | right-click the empty area (the list opens with the cursor in its search box), or **+ Block** | **+ Block** |
| See every block | **All** | **All** |
| Move a block | drag its title | tap it, then drag its title |
| Join two blocks | drag from a square or dot to another one | tap a block, tap its output in the bar, tap the other block |
| Change a value | type in the block, or click it and type in the panel beside | tap the block, type in the bar |
| Delete a block | click it, press `Delete` | tap it, **Delete** |
| Remove a wire | click it, press `Delete` | tap the block it goes into, **Disconnect** |
| Copy | click it, `Ctrl+C`, then `Ctrl+V` | tap it, **More**, **Copy**, then **More**, **Paste** |
| Write a comment | **More**, **Add a comment** | **More**, **Add a comment** |
| Take a step back (**Undo**) | the back arrow in the top bar, or `Ctrl+Z` | the back arrow in the top bar |

- On a Mac, use `Cmd` where it says `Ctrl`.
- **The panel beside the blocks** (below them on a phone) shows the picked block in sections: **Settings**, and **Advanced** (closed) for the settings most people leave alone, such as **again while it waits**. A small arrow beside a changed setting puts it back to its start value, as one **Undo** step. The help text of every block ends with the name Unreal gives it, for example *Unreal: Branch* for **If**. The block list finds a block by that name too: type `branch` or `delay`.
- **Squares and dots:** a square (**next**, **run**) passes on what happens next. A round dot passes on a value, such as a number. A wire goes from the right side of one block to the left side of another.
- While you join blocks, squares and dots that do not fit are dim. Press one, or let go of the wire on it, to read why.
- **No boxes to type in?** When the view is zoomed far out, blocks show only their names. Click or tap a block and change it in the panel beside or below the blocks, or zoom in with **+**.
- A pale block saying **Not connected, does not run** has no wire leading to it from a starting block such as **Clicked**.
- **While it plays**, blocks and wires that are running light up, and values show beside the dots. You cannot change blocks until you press **Stop**.
- **A red block** stopped because of a mistake. The words on it say what is wrong. Press **Stop** and change it.

### Good to know

- **More examples:** open **File** and pick one whose name starts with **Blocks:** (door, light switch, jump pad, moving platform, chaser, coins), then press **Play**.
- **Another way to start:** the **Script** tab also has a **Visual script** button.
- **Which kind is it?** The panel says **(blocks)** or **(code)** after each script's name.
- **Show code** opens the script as text with line numbers. You can read it but not type in it.
- **Convert to code** asks first, then makes a normal script you can edit. It cannot be turned back into blocks later, but **Undo** works until you close the page.
- Copy, paste, duplicate and **Give this object its own copy** keep the blocks.
- **A message called Visual scripts** appears when a scene's code does not match its blocks. The blocks win. **Keep the code instead** turns those scripts into normal ones with the text from the file; do that only if you trust where the scene came from. The same message names blocks with a mistake: such a script does nothing.

> **Heads up:** scripts can do anything a normal web page can do. Only press Play on scenes and scripts you trust.

## 5a. Reusable objects (Prefabs)

A **prefab** is an object you can reuse: a chair, a coin, a lamp with its bulb. Make it once, put any number of copies in the scene, and change every copy at once by changing the prefab.

1. **Make one:** select the object, open the **Details** tab (**Edit** on a phone), open **Reusable object** and press **Make "<name>" a prefab** (with your object's name for <name>). The object and its parts become the prefab, and the object itself becomes the first copy. A prefab holds its parts **one level deep**: a lamp with a bulb yes, a box with a drawer with a handle no.
2. **Put more copies:** with a copy selected, press **Put another copy in the scene**. The **Scene** tab lists every prefab under **Reusable objects (prefabs)**, with a **Put one more** button for each. Copies wear a small **prefab** mark in the object list.
3. **Change every copy at once:** change one copy the way you want it, then press **Give the changes to the prefab**. The copies that had not changed the same thing on their own take the change too.
4. **Change one copy only:** just edit it, like any object. Details lists what the copy changed on its own (its name, colour, the place of a part).
5. **Go back to the prefab:** press **Take the prefab again** and the copy drops its own changes.
6. **A prefab inside a prefab:** make a prefab from an object that already holds a prefab copy inside it. The inner prefab stays whole and is reused, one level deep.
7. **Remove a prefab:** in the **Scene** tab, press **Remove** next to it. It works only after its last copy is deleted from the scene.

Everything above is one step of **Undo**. On the command line, `prefab list` shows them and `prefab create`, `instantiate`, `set`, `apply`, `revert` and `remove` do the same.

## 6. Make things fall, stand and walk

New shapes are not solid: during Play everything passes through them until you choose something else. Only the floor from **Floor and sun** is solid from the start.

1. **Choose what an object does:** select it, open the **Details** tab (**Edit** on a phone), open **Physics** and use the list **When something touches it**.
2. **Make something fall:** add a **Cube**, choose **Falls and gets pushed** in that list, lift the cube a little (press `Page Up` a few times, or raise the **Y** number of **Place (metres)**) and press **Play**. It lands on the floor.
3. **Make something to land on or bump into:** choose **Solid, never moves** for every floor, wall and shelf you add yourself. Without it, falling things drop through and never come back.
4. **Make a character that walks:** press **Stop** and add another **Cube**. Open the **Script** tab, choose **Walk as a character** and press **Add this script**. If you had not chosen anything under **Physics** yet, this also sets it to **Character, walked by a script**.
5. Press **Play** and walk with the arrow keys or `W` `A` `S` `D`; the space bar jumps. On a phone, use the stick and the round button on the screen.

## 7. Press Play

1. Press **Play** in the top bar (or `Alt+P`, or `Ctrl+Enter`).
2. While it plays, the editor shows **Playing. Changes you make show in the game; Stop asks whether to keep them.** You can move, turn, resize and recolour an object, and the change shows in the game at once.
   - **The numbers are yours, not the game's:** the fields show what you typed, not where a script has moved the object meanwhile. Changing one number of an object a script moves puts its other numbers back to where they were when you last left them.
   - **To pick another object while it plays,** click it in the **Objects** list. Clicking in the 3D view waits until you press **Stop**. On a phone, pick the object before you press **Play**: the view and the list stay locked while it plays, and the **Edit** button opens and closes the details of the picked object.
   - **Hidden while editing:** the eye button and the **H** key hide an object in the editor only. The game still shows it, and hiding waits until you press **Stop**.
3. Use **Pause** (or **Continue**) and **One step** in the top bar to inspect what is happening.
4. Press **Stop** to return to editing. Your scene goes back to how it was before you pressed Play, unless you keep your changes: the editor then asks **Keep them** or **Drop them**. **Keep** makes them one step you can undo; **Drop** throws them away.
5. **Where the player starts looking:** Play begins from the start view, not from where you are looking now. To change it, turn the view the way you like, open the **Scene** tab and press **Use this view** under **Start view**.
6. What a script writes with `game.log()` shows briefly over the game, and stays in the **Console** panel below the 3D view. An error there has a **Show it** button, which picks the object it happened on and opens its script. **Clear** empties the list for the next run, and the line above the list counts what the scene holds.

### Look inside while playing

Press **Look inside** in the top bar while Play runs to show each object's collision shape, name and live values over the 3D view. Drag **Slow motion** to slow time down, and press **Look inside** again to turn both off. Exported games do not include this view.

## 7a. Finding what is slow

Use this when the game stutters. It measures the game, not the picture you see.

1. Press **Play**, then press **Profiler** in the top bar (it sits beside Look inside). The Profiler button shows only while Play runs, and on a screen narrower than 360 px it is hidden even then, so use a wider window for this.
2. Wait a few seconds. A panel opens at the top left and keeps updating.
3. Read it:
   - **Frames:** how many a second, and how long a frame takes. The 95% figure means that almost every frame is at least that quick.
   - **Five parts:** **Scripts** (your code), **Physics** (the bodies moving and hitting), **Animation** (characters and models moving), **Drawing** (sending the picture), **Other** (the rest of the engine). Each shows its average time a frame and its worst frame.
   - **Waiting for the screen, the graphics chip or the browser:** time that none of the parts explain.
   - **Slowest objects:** the objects that cost most. Click one to select it in the editor.
4. Press **Save report** to download the numbers as a file (`mini-engine-profile.json`). The file names your browser and device type, never you. Some browsers pretend to be another one, so you can also pick yours under **Browser** first (optional).
5. Press **Stop**. The Profiler turns off with the game. Turn it on again the next time you Play.

Good to know:
- Drawing time is the processor's time for sending the picture, not the graphics chip's time. Objects under Drawing are ranked by size (how many parts and triangles they have), not by time.
- Physics has one total. The game does not say how much time each body takes.
- Times are rough for one frame; averages over many frames are the useful ones.
- Exported games do not carry the Profiler. To measure a page on a real phone, export it with the command line's `--profiler` option (see `docs/CLI.md`).

## 7b. The performance budget and Optimize

Use this when the scene may be too heavy for a phone. The editor checks the scene against two limits, a phone and a laptop. The numbers are first choices, not measured on a real phone yet.

| Check | Phone limit | Laptop limit |
|---|---|---|
| Triangles of all models together | 150,000 | 1,000,000 |
| Biggest side of a picture | 1,024 px | 2,048 px |
| Lights that cast shadows | 2 | 4 |
| All lights | 6 | 16 |

1. When the scene is over the phone limit, a chip **Over the phone limit: N** shows in the editor. It hides itself when the scene is inside the limit.
2. Press the chip to open **Performance budget**. It shows a table of **Now** against both limits, a list of what is over, and a note at the bottom. To close it, press the **×** in its top-right corner, press Escape, or press the chip again. The **×** is big enough for a finger.
3. A model that alone takes more than a quarter of the phone triangle limit is called **heavy**. The list names it. You fix it by using a lighter file, because Optimize does not change it.
4. Press **Optimize** (in the top bar, or in the **Performance budget** bar). It fixes two things in one step:
   - it turns shadows off on extra shadow-casting lights;
   - it swaps a picture that is too big for a smaller copy, named with `(small)`.
5. Optimize does not delete lights or models. Too many lights, heavy models and too many triangles stay on the list for you to change.
6. Optimize leaves a picture alone when a script, graph or setting names it, or when a prefab, a view, a mood or a setting uses it. The note says which ones, so you can change them by hand.
7. After Optimize, the table has an **After Optimize** column so you can compare the numbers. **Undo** (Ctrl+Z) brings back everything Optimize changed.
8. A picture the editor cannot read is shown as "the picture could not be read, so its size is unknown", and it is not counted as inside the limit.
9. The **Optimize** button in the **Performance budget** bar is greyed out while Play runs.

Good to know:
- The budget only looks at the scene in the editor. For a phone result, export the game and test it on a real phone (see [Export](#11-export-as-a-web-page)).

## 7c. Things that happen by themselves (no setting)

These run without a button, so there is nothing to set. They are listed here so you know they exist.

- **Smaller models on import:** when you add a `.glb` model, the editor stores its shapes in fewer bits. Models with a skeleton (skinned animation), morph targets, or that are already compressed (Draco or meshopt) are kept as they were. Other models, including ones with simple animation that moves whole parts, are compressed. A file that gets no smaller is kept as it was.
- **Simpler copies for far-away meshes:** a mesh with 4,000 triangles or more gets two simpler copies (about 30% and 8% of its triangles). The game uses a simpler copy only when you cannot see the difference on screen, and returns to the full one when you come closer.
- **Hidden-object culling:** in a scene with box walls (for example the block-out walls in section 14b), objects behind a wall are not drawn in the main picture. They still cast their shadow. Scenes without box walls do not load this part at all.
- **Bake light:** not built yet. There is no button, progress bar or setting for it in this version. Lights are not baked into the picture in advance.

## 8. Import a model with animation

1. In **Add**, choose **3D model** (you can also drag a `.glb`, `.gltf`, or `.fbx` file onto the editor on a computer).
   - **Tip:** `.glb` and `.gltf` are the main supported formats. `.fbx` loads on demand and is optional.
2. Select the imported model.
3. Open the **Details** tab (**Edit** on a phone). The **Animation** section appears automatically for models.
4. Pick a clip from the list, press **Play preview** or **Pause**, and drag the time slider to see any moment of the movement.

## 9. Add sound

1. Select an object, open the **Details** tab (**Edit** on a phone), open **Sound** and press **Add a sound**.
2. In the **Sound** list, choose **Choose a file…**. **WAV** and **FLAC** are the safe choices without loss of quality; **MP3**, **OGG**, **Opus**, **M4A** and **AAC** make smaller files. Chrome cannot play **AIFF** or **ALAC**, and the editor warns you about them. A sound-only `.webm` file is not accepted: convert it to `.opus` or `.ogg`.
3. Press **Test** to hear it, from where you are looking now. Tick **Start when Play starts** or **Repeat** as you like.
4. **Place in space:** with **Comes from where the object is** on, the sound gets quieter with distance and moves between your ears. Switch it off for music. **Left or right** shifts it to one side.
5. **Speed and pitch:** faster also sounds higher.
6. **Effects:** **Filter** changes the tone, **Echo** repeats the sound, **Reverb** makes it sound like a room. The **Limiter** (also in the **Scene** tab) stops crackling when many loud sounds play together.
7. Exported games carry their sounds inside. Above 20 MB of sound the page is slow to open, and the editor tells you.
8. **Room sound:** in the **Scene** tab's **Sound** list, turn on **Ray-traced sound** so walls and doors change how sounds reach the player (**Ray quality** Low is for phones). Each sound's **Use the room's sound** switch in **Details** turns it off for that sound. Walls soak up sound by their material: a surface's **How it sounds** section sets its kind or how much it soaks up. **Show the sound rays of the selected object** draws the paths for checking only.
9. **Room sound during Play:** in **Blocks**, the **Set room sound** block turns the room's walls and echo on or off while the game runs. Its **room sound** choice starts as **yes**; set it to **no** so every sound plays as it was set up. Code can do the same with `game.setAudioRays(on)` (see [Script API](SCRIPT_API.md)). It does nothing in the editor until you press **Play**. Each sound's **Use the room's sound** switch still applies.

## 10. Save your work

1. The editor keeps an automatic copy in your browser (in its own storage on this device), so after a reload or a crash your scene is usually still there. **Undo** starts empty after a reload: you cannot take back what you did before it. Clearing browser data deletes that automatic copy, so always save a file for work you want to keep.
2. Open the **File** menu in the top-left corner and choose **Save a file** (or press `Ctrl+S`).
3. To open it again later, use **File → Open a file…** (or drop the saved `.json` file onto the editor).
4. **File → Back to the scene before** switches back to the previous scene you had open.
5. **Copy between scenes:** copy an object with `Ctrl+C`, open another scene (or switch to one in a project) and paste it with `Ctrl+V`, keeping its materials, scripts and files.

## 10a. Start from a starter project

1. Open the **File** menu. The top entries are the starters.
2. Choose **New scene** for a blank scene, or one of the starters:
   - **Starter: Room**: a furnished room with a door to open.
   - **Starter: First person**: walk and look around from the eyes.
   - **Starter: Third person**: walk with the character in view.
   - **Starter: Top-down**: move from above, like a map.
   - **Starter: 2.5D platformer**: jump along a side view.
3. The starter replaces the open scene. If you have unsaved changes, the editor asks first, so save your work first (see section 10) if you want to keep it.
4. If a starter is not in your copy of the editor yet, the editor shows a short message and keeps the scene you have open.

## 10b. Files and starter sounds

1. Open **Files** with `Ctrl+Space`, **Scene → Files → Show in Files**, or **More → Files** on a phone.
2. Filter by **All**, **Models**, **Pictures**, **Sounds**, **Videos**, **Materials**, **Surroundings** or **Scripts**, or type in **Search files**.
3. Pick a tile to **Add to the scene**, **Use on …**, **Show what uses it** or **Remove**, or drag a tile onto the 3D view or **Details**.
4. Under **Sounds**, ready-made starter sounds (jump, coin, hit, click) work offline and can be added to any object.

## 10c. Multiple scenes in one project

1. Open the **Scene** tab and go to **Project**, then press **Make a project from this scene**.
2. Press **Add scene** to create another scene, **Open** to switch to it, **Make start** to choose which scene opens first in the exported game, or **Remove** (with **Put back** if you change your mind).
3. In **Blocks**, use **Load scene**, **Keep when the scene changes** and **Show menu** (or `game.loadScene(id)` in code) to move between scenes and show a start or pause menu.

## 11. Export as a web page

1. Open the **File** menu in the top-left corner and choose **Export as a web page**.
2. The editor downloads a single HTML file that plays offline, including physics only when your scene needs it.
3. Open that file in a browser to test it. A YouTube video is the one thing that does not play this way: put the file on a web host (or a local web server) and open its web address.
4. If a script has a typing mistake, the editor tells you which object and which line. The file is still saved, but that script does nothing in it.

## 11a. Screen fit for exported games

1. Open the **Scene** tab and go to **Screen**.
2. Choose **Fit in the window** (**Fill** covers the window; **Keep the shape** adds bars to keep the proportions) and set **Shape (width to height)** (for example `16:9` or `4:3`).
3. Tick **Full-screen button** to show a full-screen toggle in the exported game, and **Turn-phone notice** to remind phone players holding a wide game upright to turn their phone sideways.

## 11b. First-person walking for exported games
1. Open the **Scene** tab and go to **Walking**.
2. Tick **Walk in first person**. The player now sees the scene from the eyes, and the game carries the walking part only when a scene asks for it.
3. Set **Speed (m/s)** (how fast the player walks, from 0.5 to 10) and **Eye height (m)** (how high the eyes are, from 0.5 to 2.5). The arrows beside each box put back the default: 3 m/s and 1.6 m.
4. In the exported game, the player can walk in three ways:
   - **WASD** or the **arrow keys** walk and turn; on a phone, use the stick on the screen.
   - **Drag** the picture to look round.
   - **Click the floor** or an object to walk there, round furniture. Clicking an object walks to it and then does what it does.
5. Unreal users: this is the First Person Character setup, and the speed and eye height are its Max Walk Speed and Base Eye Height.
6. Every change is undoable with **Undo**.

## 12. Save a view, compare with a photo

1. Turn the 3D view the way you like, press **Views** over it and choose **Save this view**. Click the view's name to jump back to exactly that spot.
2. Under **More** you can rename, reorder, replace or delete a view, and **Choose a picture…** to lay a photo over the 3D view. You can still turn the view and pick objects through it.
3. Use the **See-through** slider, or tick **Wipe line** under **More** to drag a line across the picture. **Hide picture** puts it away.
4. The picture stays in the editor and never goes into the exported game.

## 13. Screens and videos

1. Select an object, open the **Details** tab (**Edit** on a phone) and open **Screen**.
2. In **Screen shows**, choose **A picture**, **A video** or **A drawing made by a script**. If the scene has no picture or video yet, the editor asks you for a file. You see the screen right away, before you press Play.
3. A video can also be added with the **Video** button in **Add**, or by dropping the file on the editor. With an object selected it goes on that object; with nothing selected you get a new standing screen. Use **MP4** or **WebM**.
4. Videos are silent in the editor. Tick **Show movement** to watch one while you build. Tick **Sound in the game** if Play should have sound; browsers allow it only after a click.
5. **Screen brightness** makes it stronger or weaker. **More** holds the sides it is on, **Hard pixels** and, for drawings, their size.
6. **Stay sharp** keeps a picture, video or drawing at full resolution over the retro look, so words on it can be read. It can cost a little speed, more the more of the view such screens fill: up to about 6% in our test with seven small labels and a TV-sized screen (software drawing, not measured on a graphics card or a phone). Use it where there is something to read. Such a screen also skips the retro colours and dithering (the dotted shading), so it can look a bit stronger than what is around it. Without the retro look it changes nothing.
7. **Tilt-spin (sprite sheet):** when **Screen shows** is **A picture**, open **Tilt-spin (sprite sheet)** under **Screen** to spin a flat picture at a tilt and bake it into a sprite sheet that plays smoothly on phones and computers.
   - Use the live preview at the top (with **Pause preview** / **Play preview**) to tune **Squash** (how flat the tilt looks), **Tilt direction** (angle in degrees), **Centre X** and **Centre Y** (`0.5` is the middle), **Frame count** (`4` to `64` frames per turn), **Spin speed** (turns per second), and **Sampling** (**Crisp** for sharp pixel art or **Smooth** for soft edges).
   - Press **Bake to sprite sheet** to save the baked sheet (automatically scaled to fit within `2048×2048` pixels) as a new picture in the scene and play it on the screen. Once baked, you can adjust **Frames per second**, toggle **Repeat**, or press **Clear sprite sheet** to go back to a still picture. One **Undo** takes the bake back.
8. A drawing stays dark until a script draws on it in Play.
9. **Your own video on the room's TV:** in the owner's room example, open **Big TV** in the list of objects, select **TV picture** and add your video with the **Video** button. It plays first when the TV is turned on. Keep it small: the video is saved inside the game.
10. **A YouTube video on the room's TV:** turn the TV on and press **next** until it plays. To change the video, open **Big TV**, open the **Script** tab and replace the address after `youtube:` (change the `title` beside it too). It needs the internet and the game opened from a web address (see [Export](#11-export-as-a-web-page)); opened as a file from disk, the TV shows only the video's title. Furniture can pass in front of the video, as in a real room. YouTube's rules forbid covering its player; letting the room do it is the owner's choice for this art room.
11. **The surroundings, like a window:** a flat object can show the outside (a picture of a view) as if it were a window.
    - You need a surroundings picture in the scene first. Open **Files** (see [Files and starter sounds](#10b-files-and-starter-sounds)), filter by **Surroundings**, and add one. Without one, **The surroundings, like a window** is not listed under **Screen shows**.
    - Select the object, open **Details → Screen** and choose **The surroundings, like a window** in **Screen shows**. If no surroundings picture is chosen yet, the editor asks you for a file.
    - **Show movement** plays the view while you build. It always moves in Play.
    - **Screen look** has **Clean**, **LED wall** and **Broken**. **Clean** removes the screen's extra effects, and that includes your **See-through and glass** settings (they start again from the defaults when you change the look back). **LED wall** and **Broken** keep your see-through settings.
    - Open **See-through and glass** to set **See-through** (0 is solid, 1 shows what is behind), **Glass reflection**, **Blur of reflection**, and **Glitch fade** (on: the flicker becomes a quick fade into a moving glitch).
    - **Screen brightness** works here too.

## 14. The look of the picture

1. Open the **Scene** tab and open **Look of the picture**.
2. Start with a ready look: **Natural** (no changes), **Film**, **Cosy** or **Crisp**. It sets all the settings below except the retro look, and one **Undo** takes it back.
3. Hold **Before** (mouse, finger or `Space`) to see the plain picture; let go to get your look back. **Show the look while editing** switches it off for longer. The game keeps your look.
4. **Exposure** and **Colour:** brightness, contrast, saturation and warmth. In **Tone**, **Usual** and **Film** look the same while the retro look is off; **Neutral** changes colours least.
5. **Glow**, **Contact shadows** (soft dark where things touch; phones leave it out), **Dark corners** and **Smooth edges**.
6. **Retro look** gives big pixels and few colours, and **Pixel size** sets how big. A game can also let players switch it off and on while playing (such as **Pixel look** in **The owner's room**, the **Set retro look** block or `game.setRetroLook(on)`, or `?retro=on` / `?retro=off` in an exported page): exported pages remember the player's choice on that device, while editor **Play** ignores that device choice and **Stop** puts the editor's look back.
7. **Pleria** turns the 3D picture into a mosaic of coloured tiles (off by default). With **Follow shapes** on (default), pieces follow object outlines and surfaces without crawling as you move; turn it off for plain grid squares. Pick **Style** (**Calm** for gentle rows and soft lines, or **Lively** for darker lines and swirling pieces), set **Smallest piece** (2 to 24) and **Largest piece** (4 to 48) to control piece sizes, and use **Raised pieces** to light tile edges and material shine from the scene's lights. Choose what fills the **Empty space** between tiles (**Flat colour**, **Dark gaps**, or **Sharp picture**), and set **Square size** (2 to 32; scaled to the window so tiles stay proportional on phones). Open **Advanced** for **Smallest shape** (`0` allows any size), **Shape contrast**, **Line darkness**, **Shade variety**, and **Unevenness**. Pleria works together with **Pixel look** (**Retro look**): Pleria tiles the retro picture while pop-up messages and menus stay sharp.
8. **Quality** says how much the game may spend on the picture. **Automatic** is a good choice. On a computer the **Quality** button in the top bar changes the same setting.
9. The reset arrow beside a setting puts its usual value back.
10. For a sky and matching light in one click, open **Sky and light** in the **Scene** tab and pick **Ready surroundings** (**Day**, **Sunset**, **Night**, **Studio**, or **None**). Chosen materials and surroundings are saved inside the scene so exported games still work offline.
11. **Measure cost** (under **Speed on this computer**) times each look effect on and off on this computer and shows “about N ms on this computer”, “too small to measure”, or “off at this quality” per effect. It changes nothing in the scene and adds nothing to an export.

## 14a. Reflection points

A reflection point is an object that shiny surfaces mirror instead of the whole surroundings, so a chrome ball shows the wall right next to it.

1. Press **Add** and choose **Reflection point**. It lands on an empty object; pick that object to set it.
2. Open the **Details** tab (**Edit** on a phone). Under **Reflection point** set **Size of the box** (metres, each side 0.1 to 200), **Detail** (64, 128 or 256; sharper costs more) and **Strength** (0 to 10).
3. **Update** retakes the pictures after you move or resize the point, or change the lights or materials around it.
4. **Remove** (under Reflection point) clears the settings but keeps the empty object; **Delete** removes the whole object. A scene holds at most 8 reflection points; on the 9th the editor says so.
5. The box is drawn around the selected point so you see its area. Undo and Redo work like every other change.
6. Reflections in flat mirrors are approximate - the room is treated as a ball around the point - so reflections near flat mirrors are not a perfect mirror.

## 14b. Block-out walls (doors, windows, rows and rings)

A block-out wall is a solid, wall-shaped block made in one step, with no model or collider to set up. You can cut doors and windows through it and repeat it as a row or a ring. Unreal calls it a Box Brush.

1. Press **Add** and choose **Block-out wall**. It lands on the floor at 4 m wide, 2.6 m tall and 0.2 m thick, with no holes. Pick it to set it.
2. Open **Details** (**Edit** on a phone). Under **Block-out wall** set **Width (m)**, **Height (m)** and **Depth (m)**.
3. Press **Cut a door hole** or **Cut a window hole**. The editor finds the first free place in the wall, from the left, so holes never touch. A door is 1 m wide and 2.1 m tall; a window is 1.2 m wide and 1 m tall, 1 m off the floor.
4. Under each **Hole** you can change **From the left**, **From the floor**, **Width** and **Height** (all in metres, measured from the bottom-left corner of the front face). Press **Fill this hole in** to remove it. A wall holds at most 12 holes.
5. **Repeat the wall** chooses **No, one wall**, **A row of copies** or **A ring of copies**. A row sets **Copies** and **Step between (m)**, the distance from one middle to the next. A ring sets **Copies** and **Radius (m)**, how far the copies stand from the middle of the ring. Copies go from 1 to 64.
6. A hole that leaves the wall, or two holes that touch, is refused and the editor says why. Undo and Redo work like every other change.

## 15. Moods

A mood is the same scene with another sky, light and colours, like day and night. The example **The owner's room** has five.

1. Press **Mood** above the 3D view and pick one. Looking changes nothing. **Plain scene** takes you back.
2. To make one, press **Mood**, then **New mood from my changes**. Change the sky, the lights, colours, the look or where things stand, then press **Keep as mood**. The plain scene is as it was before, and one **Undo** takes it all back. **Stop** keeps your changes in the plain scene instead.
3. While a mood is shown, **Save what I see as a mood** makes a copy of it.
4. To change a mood, press **Edit** and use **Moods** on the **Scene** tab. Tick a value to give the mood its own; greyed values follow the plain scene. Select an object to hide, recolour or move it in this mood. A **Sky and floor** light (the room has one) also has a **Ground colour**, the colour that comes up from below. The other tabs and sections still change the plain scene.
5. In **Moods** you can also rename it, base it on another mood, set **Change time (s)** (how long the game takes to fade into it), tick **The game starts in this mood**, or delete it.

## 15d. Stories: a Pen to Ink story in the scene

A story is the dialogue and choices you wrote in Pen to Ink. Mini Engine plays the compiled file (`story.compile.json`).

1. **Import it:** open **Files** and press **Import story**. Pick `story.compile.json`, or pick `scene.json` together with the files it names (`story.compile.json` and, optionally, `story.generated.ink`). The story shows under the **Stories** folder. One import is one undo step: **Ctrl+Z** takes it back.
2. **Turn it on:** in **Files**, pick the story and press **Use in this scene**. Or open **Scene → Story**, pick a **Story file**, and press **Turn on story**.
3. **Set how it starts** in **Scene → Story**:
   - **Start at knot** is the part of the story to begin with. Empty means the top.
   - **Start when Play begins** starts it by itself. Turn it off to wait for an object.
   - **Text box** puts the text at the bottom, at the side, or not at all.
4. **Add speakers** under **Characters**: a name, a colour, an optional picture, and an object in the scene they stand by. Press **Add character**.
5. **Make an object start a part of the story:** pick the object, open **Details → Story beat**, press **Add story beat**, and type the knot name (the part of the story, as Pen to Ink named it).
   - **When clicked** and **When walked up to** say what starts it.
   - **Only once** and **Pause the world** change how it behaves.
6. **Turn it off:** **Scene → Story → Turn off story**. You cannot turn it off while an object still has a story beat; remove those first.

Good to know:
- A story file can only be removed from **Files** when no scene uses it.
- A plain `.ink` file cannot play on its own. Compile it first, or pick it with `story.compile.json`.
- The editor does not check that a knot name exists in the story file. If it does not, the part of the story will not start.

## 15a. Side panels and screen-reader labels

1. Select an object, open the **Details** tab (**Edit** on a phone) and open **Side panel**.
2. Press **Add side panel** to give the object a screen-reader hotspot button and an optional side drawer.
3. Fill in **Label** (the name read by screen readers), **Heading** and **Text**. Press **Add item** to add a title, note, link label and link address (`https://`, `http://` or `#`) to the list.
4. Open **More** to choose whether clicking the object opens the drawer (**Open drawer on click**) or only keeps its label and script click action, and whether opening it pauses Play (**Pause game while open**).
5. In Play and exported pages, keyboard visitors can press `Tab` to reach the hotspot buttons, scroll the drawer, toggle **Pause** or press `Escape` or **Close** to return to the room.

## 15b. The Action list (what happens in the scene)

The **Actions** tab lists every action the scene can make: a click that plays a sound, a script that moves an object, a mood change. It is a sound list too, and it shows sounds nothing uses.

1. Open the **Actions** tab on the right (section 1 shows where the tabs are).
2. Each row says which object does it, what starts it, what happens, and its **Sound** and **Animation**. Press a row to select that object.
3. A row marked **can't tell** means the code does not say which object or sound it means (for example, a name made while the game runs). A row marked **none yet** means nothing is set, such as an object with no sound of its own. These are different things.
4. Type in **Search actions** or pick a **Kind of action** to narrow the list.
5. **Export CSV** or **Export JSON** saves the list to a file for a spreadsheet or a sound list. A cell that starts with `=`, `+`, `-` or `@` is written as text, so a spreadsheet does not run it.
6. Unused sounds are marked **unused** in the sound list. Under the list, **Objects with no action** names the objects that do nothing yet, for the animators.
7. Each side panel shows as **Opens side panel**, with **Hotspot button** for the screen-reader button or **Clicked** when a click opens it.
8. The scan only reads your scripts. It never runs them, and a script that does not read correctly shows **can't read this script**.

On the command line: `mini-engine actions list scene.json`, with `--csv` or `--json`, and `--out file` to save it.

## 15c. Visual effects (fire, smoke, rain)

1. Press **Add** and pick **Fire effect**, **Smoke**, **Sparks**, **Rain**, **Dust**, **Steam** or **Burst**. It needs no code and no pictures.
2. In **Details**, open **Visual effect**: choose **Effect**, **Amount**, **Size**, **Speed** and **Colour**. Any object can have one: select it and press **Add an effect**.
3. In the editor only the selected effect moves. **Play again** restarts it. Press **Play** to see them all.

Move, turn or size the object to move, turn or size the area the effect comes from. Rain falls about 6 m, so keep it high up.

**Burst** is one puff. It waits: the ready-made behaviour **Effect when clicked** puffs it on a click, and the blocks **Start effect**, **Stop effect** and **Burst** do the same from a visual script. Stop effect makes no new particles; those in the air finish. Untick **Start when Play starts** for an effect that waits.

On a phone the game thins effects by itself to stay smooth. **Remove effect** takes one off, and Undo brings it back.

## 15e. Now reading: your AniList list on a screen (example)

An example you can open and change. A screen shows the manga or light novel you read most recently on AniList: its title, your chapter and its cover. It reads a public AniList list, so it needs no key and no login.

1. Press **File → Open a file…** and pick `examples/now-reading/now-reading.json`.
2. Select **Now reading board** and open the **Details** tab. Under **Settings of Now reading**, set **AniList username** to your name on AniList. `your-anilist-name` is only a placeholder.
3. Press **Play**. The screen shows your newest in-progress entry, and it checks again every 10 minutes while the game runs.
4. To put it on a website, export the game as usual (section 11). The exported page reads AniList when it opens.

Good to know:
- **Your list must be public** on AniList. Otherwise the screen stays on its quiet "NOW READING" label.
- **Quiet fallback:** a placeholder name, no internet, a private or empty list, or a cover that will not load never shows an error. The screen shows whatever title and chapter it has, or just the label.
- **Covers** depend on the browser. A page opened from a file on your computer may or may not show the cover. The title and chapter show either way. Check the cover in a real browser before you rely on it.
- **Only public information is read.** The name you type is the only thing sent to AniList.

To change the example, edit `now-reading.script.js`, then run `node examples/now-reading/make-scene.mjs` to rebuild the scene file.

## Our words and Unreal's

If you know Unreal, these are the same things:

| Here | In Unreal |
|---|---|
| Place and size | Transform |
| Colour (of a material) | Base Color |
| Roughness, Metal | Roughness, Metallic |
| Bumps | Normal |
| Shade in corners | Ambient Occlusion |
| Glow | Emissive Color |
| Solidness | Opacity |
| Glass, How much light bends | Translucent, Refraction |
| Lacquer | Clear Coat |
| Repeat, Shift | UV Tiling, UV Offset |
| Seen from both sides | Two Sided |
| Exposure | Exposure Compensation |
| Tone | Film (tone mapper) |
| Warmth | Temperature |
| Glow around bright things, Glow starts at brightness | Bloom Intensity, Threshold |
| Contact shadows | Ambient Occlusion (screen space) |
| Dark corners | Vignette |
| Smooth edges | Anti-aliasing |
| Quality | Scalability |
| Reusable object (prefab) | Blueprint (Unity: Prefab) |
| Line up, space evenly | Alignment Tools |
| Window menu | Window menu |
| Reset layout | Load Layout > Default Editor Layout |
| Surroundings | Sky Light, HDRI Backdrop |
| Mood | Level variant (Variant Manager) |
| Put on floor | Snap to Floor |
| Objects list | Outliner |
| Details tab | Details |
| Find a setting | Search Details |
| Blocks | Blueprint |
| A block's name in help text | the Blueprint node name, for example Branch for If |
| Advanced (in the block panel) | Advanced (in Details) |
| Files | Content Drawer |
| Console | Output Log |
| Side panel | UMG Widget |

## Shortcuts at a glance (computer)

| Key | Action |
|---|---|
| **W / E / R / Q** | Move, turn, size handles, or hide handles |
| **F / Home / End** | Focus selection / see everything / put on floor |
| **H** | Hide the selected object while editing |
| **G** | Hide or show all helper lines and marks, to see the view as the game shows it |
| **Right button + W A S D, Q E** | Fly while you hold the right mouse button |
| **Ctrl+C / V / D** | Copy, paste, duplicate |
| **Del** | Delete selected object |
| **Ctrl+Z / Ctrl+Shift+Z** | Undo / redo |
| **Ctrl+S** | Save a file |
| **Alt+Shift+Arrow** | With a panel's tab in focus: move the panel |
| **Alt+P / Ctrl+Enter** | Play and Stop |
| **?** | Open the editor's built-in Help list |
