# Vehicle editor

Visual editor for `*.vehicle.json` files (format `vehicle` in `@nox/formats`). Served by the
game's dev server like the scene editor: `npm run dev`, then open `/editor/vehicle`
(`/editor` lists all editors). Not part of builds.

Vehicles live in `src/game/vehicles/<name>.vehicle.json`. The vehicle's models, engine sound and
animation files live in the same folder. Every file field has an **Import…** button that copies a
file there from your computer (a `.gltf` can be imported together with its `.bin` and textures).

## What you can edit

| Section | What |
|---|---|
| Vehicle | Model (main part), model position / rotation / scale (gizmo: `W` / `E` / `R`), mass, body part (mesh), center of mass |
| Wheels and suspension | Per wheel: its own model (imported) or a part (mesh) of the vehicle model, center (gizmo), radius, width, steering / drive / brake / handbrake, suspension (rest length, travel, stiffness, damping). "Auto-detect" matches mesh names such as `wheel_front_left` |
| Engine | Max and reverse speed, acceleration, brake force, steering angle |
| Deformation | How much the body dents in a crash (0 rigid … 1 soft) |
| Sound | Base engine sound, volume, pitch at idle and at top speed, with a preview slider |
| Driving camera | Offset, look-at offset, field of view |
| Entering the vehicle | **"Characters can get in"** switch. When on: seats (driver, position, exit position, pose) and doors (own model or part, hinge, open angle / time, seat it leads to). **2 doors / 4 doors** creates the doors, the seats and the entry spots in one click |

**Entry animation.** For a door, press *Place entry animation…*: a purple ghost character
appears next to the door. Move it with the gizmo (`W`) and turn it (`E`) to set where the
character stands and which way it faces when the enter animation starts. Pick the animation clip
and file; the model is the character that enters, so only the animation is chosen here. The exit
animation is set the same way (the exit position is the seat's *Exit position*). A door that
leads to a seat must have its entry placed, or the file will not save.

Parts (body, doors, wheels) are either separate models you import per part, or separate meshes of
the vehicle model chosen by name. Selecting a point in the 3D view highlights its part of the panel.
The trunk is not supported yet.

## 3D view

Same workbench layout as the scene editor: the view with floating tools (camera, focus, move /
rotate / scale, snapping), the **Outliner** listing every point that can be placed (model, center
of mass, wheels, seats, exits, hinges, entry animations) and the **Details** panel with the settings.
Orbit with the mouse. Click a point in the view or in the Outliner (or press its ◎ button in Details)
to select it. `W` moves, `E` rotates (the entry ghost or the model), `R` scales the model, `G`
toggles snapping, `F` focuses the selection, `Esc` deselects. `Ctrl+S` saves; **Play** saves and
opens the game. Details lists any problem that would stop the file from saving.

## Not done yet

Undo / redo, test drive, previewing a door opening, previewing the real character model in the
entry ghost (it is a capsule), trunk. In the game, the framework's `Vehicle` component drives
these files (see the framework README, "Vehicles"); it does not use the seats, doors, sound and
deformation settings yet.
