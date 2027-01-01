# User guide

[Back to README](../README.md)

Detailed browsing, playback, and animation import instructions.

## Browse and preview

Use **Choose folder** to open an asset library, then select a file to preview it. Press **Ctrl+F** to search by file name or folder. Use the List and Grid buttons beside the collection name to change the layout.

Above the preview, the folder icon opens the selected file in Explorer. **Open in Spine** launches the editor. Expand **File details** to see the file size and switch between related formats.

For playback, place a `.skel` or skeleton `.json` beside an atlas with the same base name and all the atlas page images. If the folder contains only one skeleton and one atlas, their names can differ. A `.spine` project can use a matching export in its folder. A numbered project such as `001.spine` can also use the folder's only skeleton, including when it is exported as both JSON and binary. Folders with ambiguous exports require matching names. Raw editor projects can be opened in Spine but cannot be rendered directly.

Preview discovery accepts both `.atlas` and Unity `.atlas.txt` files, including uppercase extensions and multiple texture pages. When both atlas forms have the same name, `.atlas` takes priority. Source exports do not need to be renamed. When a binary has an unsupported or custom version header, project and binary previews use a supported JSON export with the same filename stem when available. The preview status identifies this fallback; source files remain unchanged.

Use Left/Right to browse adjacent files and Up/Down to move between visual rows in the library. Highlighting updates immediately; the preview loads after 200 ms without another arrow press, so holding a key skips intermediate loads. Navigation follows the current search/category filters and scrolls the highlighted card into view. Arrow keys retain their usual behavior in text fields and controls. Click the animation canvas to pause/resume, or drag left/right to scrub the animation while paused. The selected asset has a copper outline.

Each animation tile shows the clip name and duration. A check mark identifies the active clip. The shared toolbar provides pause/play, restart, loop/play-once, speed, timeline scrubbing and forward/backward frame stepping. Frame stepping uses the export's FPS when available, otherwise 30 FPS. Skin selection remains available for exports with multiple skins.

The app restores the last folder, selected asset, search, library scroll, list/grid view, favorites filter, playback speed, loop mode, and animation choice. **Recent folders** remembers the last ten folders; **Rescan folder** refreshes the current library. A missing folder produces an error and leaves Choose folder available.

The library and importer each remember their window size and maximized state when closed. They restore those settings on reopening; saved sizes are fitted to the current display. A minimized window reopens normally or maximized, rather than staying minimized.

Each collection remembers its own selected asset, search, and scroll position. Visit **Favorites**, **Append list**, or a custom category, then return to **All assets** to resume browsing where you left off. This position is retained when the app restarts while another collection is open.

Use the star on an entry to bookmark it and **Favorites** under Library to open your global bookmarks across all folders. Favorites store absolute file paths and can be previewed regardless of the active folder. Existing bookmarks migrate automatically. Missing or moved files stay bookmarked with an unavailable status, and their full paths remain visible. **Grid** shows larger thumbnail cards. Thumbnails are captured as you preview visible assets, rather than rendering the entire collection in the background. Pause at a useful frame and click the camera icon (**Update thumbnail**) to replace a thumbnail. Thumbnail PNGs are cached in Electron's user data directory; original assets are never modified.

Tick **Hide .skel files** above the file list to hide standalone binary exports. The setting is remembered between sessions; `.spine` projects continue to use their associated exports for playback.

Skeleton `.json` files appear in the file list and preview directly, just like `.skel` files. Ordinary application JSON is ignored. JSON files remain visible when **Hide .skel files** is checked. Uppercase `.JSON` extensions and UTF-8 files with a byte order mark are supported.

## Categories

Create a category with the name field and **+** button. Each category gets a distinct color. Use the tag icon on an asset to add or remove category memberships, and click a category or tag to browse that collection. Names must be unique and at most 40 characters. Renaming or deleting a category preserves the asset files and their other memberships.

In a custom category, click the red map pin at the lower left of the selected card to **Locate in All Assets**. The library clears the search and scrolls to the highlighted project. If the project is outside the current library, its folder opens. If **Hide .skel files** would hide it, the filter turns off for this session. Returning to the category restores its search, selection, and scroll position.

## Append list

Click the stack icon on a library card to save it as an import source. **Append list** is a built-in global collection beside Favorites, independent of the active folder and custom categories. It keeps absolute file paths across restarts. Click the highlighted stack again to remove the bookmark. This keeps the source files.

In the import workspace, choose a saved project under **Append list** and click **Use as Import**. Main stays open and no folder picker is needed. You can also click **Import animation** on an entry in the library's Append list to open it directly as Import. **Add current source to list** saves a project already open in the Import pane, including a working project reconstructed from exports.

The library and import workspace share updates immediately. Missing files stay listed as unavailable; sources missing the required `images/` folder cannot be used until that folder is present. **Refresh list** rechecks availability. Saving an export still follows the existing working-project reconstruction flow when its folder has no `.spine` project.

## Back up and restore the library

Click **Export library** at the bottom of the sidebar and choose where to save the JSON file. The backup contains the current and recent folder links, global Favorites, category names/colors and asset memberships, Append sources, browsing positions/search/view, Hide .skel preference, and saved Spine CLI settings. Missing bookmarked files are included too.

Click **Restore library**, choose a backup, and review its counts before choosing **Restore library** in the confirmation. Restore replaces the current library and preferences. Close the Import animation window first so an open import session does not retain conflicting settings. After restoring, the library reloads and checks file availability.

Before replacement, the app saves the current library to `library-backups/before-restore-<timestamp>-<id>.json` in its Electron user-data folder. The success dialog gives the complete recovery path. To undo a restore, use **Restore library** again and choose that recovery JSON. Canceled operations and invalid or unsupported backups leave the current library intact. If a preference write fails, the app rolls back the Append list and reports the recovery location.

Backups contain absolute paths and metadata; keep the actual `.spine`, exports, atlases, images, and reconstructed import working folders separately. On another computer, the files need to be available at the same paths. Missing links remain bookmarked as unavailable. Thumbnails, temporary import sessions, and window sizes are excluded. See [the backup format](LIBRARY_BACKUP.md) for the JSON structure and compatibility rules.

## Clear obsolete import sessions

Close the Import animation window, then choose **Import → Clear obsolete import sessions…**. Review the folder path, count and size. **Cancel** is the default. **Move to Recycle Bin** sends the approved sessions to the Windows Recycle Bin. Emptying the bin reclaims disk space.

Cleanup considers only this profile’s generated import folders that have been inactive for at least 24 hours. They may include previews, temporary exports and reconstructed working projects. The app keeps the current session, saved results, working copies with detected edits, and sessions linked by the current library, Append list or automatic recovery backups. It checks again before moving folders and skips changed sessions.

Other profiles, external projects and separately exported library backups may also depend on these folders. Save any working project you need elsewhere or bookmark it in this library before cleanup. A test shortcut with an isolated profile only cleans that profile.

## Import animations into another project

Open **Import → Import animation…** from the app menu, or select **Import animation** in the library. The separate workspace shows Main and Import side by side, with skeleton, animation, and skin selectors and independent playback timelines.

The workspace guides you through five steps: **Open projects → Choose animations → Names & images → Preview → Save project**. Later steps stay greyed out and unavailable until their prerequisite is complete. Open both projects, check your animations and select **Continue to names & images**, then configure and **Review import**. A successful **Preview merge** unlocks the final save step. The progress bar and Continue buttons take you between available steps. Changing the animation selection requires confirming it again; editing reviewed settings locks Preview and Save until you review and preview again. Copper marks the current step and primary actions.

Each input must have a `.spine` file and an `images/` folder beside it, in separate project folders. Choose the intended `.spine` file if a folder contains several. When only a skeleton JSON or binary export is available, **Create working .spine copy** reconstructs a project and copies its images into the app's import workspace. Original files stay unchanged. An installed, activated Spine editor is required for this feature; configure its command-line executable under **Spine installation**. Ordinary library previews still work without the editor.

Legacy 2.x exports are reconstructed through Spine 3.8, which supports command-line import, then upgraded by Main when needed. Standard legacy binaries use the same decoder as library previews. Custom binary headers use a matching JSON export when present; unknown headers are never interpreted as editor version numbers. Source version metadata is retained, and attachment hide keys remain hidden. Spine 3.8.99 is requested when no 3.8 patch is installed.

Opening the same project again loads its earlier preview right away, including after restarting the app. The app builds a new preview when the `.spine` file or any image it uses has changed. **Clear obsolete import sessions…** also removes old saved previews; they are rebuilt the next time you open the project.

Main uses copper and Import uses sage. The two preview panes stay aligned when paths wrap. **Auto fit** follows the current visible pose during playback and scrubbing, excluding transparent effect attachments. It expands immediately for newly visible effects and eases into smaller poses. **Fit animation** switches to a fixed view of the full selected animation; turn **Auto fit** back on to follow the current pose. Click a preview to pause or resume; drag left or right to scrub and remain paused. The timeline slider is also available.

The importer reads fresh JSON from the saved projects, with nonessential data enabled. Main must use the same Spine version or a later version than Import. Earlier projects are converted by the Main editor in a working copy; version strings are never changed to bypass format compatibility. The matching editor versions must be available through the Spine launcher.

Under **Choose animations**, select one or more animations from the Import skeleton, or choose **Select all**, then **Review import**. **Clear selection** clears the checklist and disables review until you choose an animation. A batch creates one output project with a separate parent and dependency rig for each animation. Each clip keeps its own keys and timing and hides the other imported rigs during playback. Numbered image sequences can share their copied images across rigs. The dependency pass retains setup-visible attachments, ancestor and weighted-mesh bones, linked meshes, clipping and path dependencies, constraints, events, and referenced images needed by each selected animation. Unselected animations and their unused assets are excluded.

The Import pane's **Preview animation** selector follows the choice for a single-animation import. With multiple animations checked, changing the preview leaves the batch selection intact. A single animation supports **New animation name**. For a batch, the reviewed mapping table includes an editable animation row for each clip; names must be nonempty and unique. Editing a name requires another review. Use **Preview imported animation** in the combined preview to inspect any reviewed clip, then save them together. The saved project is re-exported and every imported animation's attachment selections are verified before publishing the result. The import report lists all source/output animation names and per-animation verification results.

Set **Import prefix** to name the imported parent groups and new assets; it defaults to `ImportedMain`. Each animation gets a parent directly under Main's root at X = 1000, adding a number when needed (`ImportedMain2`, `ImportedMain3`, and so on). Each imported parent receives a distinct color, and all its descendant bones use that same color. Bones, slots, attachments, skins, constraints, and events receive consistent names. Use **Find / Replace** or edit individual bone and attachment results; batch mapping rows identify their source animation. Review again after each change.

After the first **Review import**, **Image sequences** lists numbered image groups used by the selected animation, separated by source folder and skin. Detected, unambiguous groups start with short replacement names such as `Sequence1_001.png`. Set **New name (before number)**, an optional suffix, starting number, and zero padding, then review again. This replaces the original naming completely: `Lightning_` produces `Lightning_001.png`, without adding source folders, skin names, or import prefixes. Turn off **Replace the original names** for a group to keep the standard generated names. The filename preview sorts frame numbers numerically and closes gaps: `2, 4, 8, 10` can become `001, 002, 003, 004`. Attachment names, image paths, deformation/linked-mesh references, and attachment keys update together; source images and keyframe times stay unchanged. The same source image reused across several slots is counted once, renamed once, and copied once. Each slot keeps its own attachment, transforms, and animation keys; the sequence UI shows how many slots share the images. Genuinely different images with the same frame number, or distinct attachments sharing an image inside one slot, remain flagged to prevent merging unrelated data. Output name collisions also block saving.

For native Spine sequence attachments, the number must remain last, so suffix text is placed before the number. The preview shows this layout; sequence start/padding changes while frame indices, setup frame, count, and timing remain intact. Sequence-managed mapping rows are read-only until that group is disabled and reviewed again. **Reset to short new names** reviews the import again with fresh replacement names. Automatic names skip names already used in Main.

**Images subfolder** is required. Enter a name such as `Effects/Impact` to store the new images under Main's `images/Effects/Impact/`. Every import uses a fresh subfolder: an existing name becomes `Effects/Impact-2`, then `Effects/Impact-3`, and the review shows the exact destination. The initial folder name follows the import prefix until you edit it. Attachment display names match the copied image filenames without the extension, and their image paths include the selected subfolder. Image sequences retain their numbered-frame naming. Existing Main images keep their paths. Blank or invalid folder names and missing required files stop the import.

**Create new skins for imported attachments** starts off. The **Import preview skin** selection, including its default-skin fallbacks, is baked into Main's ordinary default attachments. The imported artwork remains available with Main's existing skins or with no named skin active. Linked meshes, deformation keys, skin-required bones, and constraints are retained for the selected variant. Enable the option when you need selectable prefixed source skins; a batch shares these skins across its separate rigs. In this mode, activate the indicated imported skin in Spine to display its artwork. The app preview selects that skin automatically. Review again after changing these options or the selected Import skin.

**Preview merge** plays a selected imported animation alongside Main's setup pose. **Save into Main folder** is the default: it creates a new `.spine` file beside Main and puts the new images in the reviewed subfolder. No output-folder picker is needed. Main's existing animations and other skeletons are retained; the new animations contain only remapped Import timelines. Use **Use result as Main** to perform another import.

**Save the new project beside Main** starts enabled. The app creates a file such as `Main-ImportedMain.spine` and an accompanying import report. Existing project files and assets are preserved, and an existing output project name receives a numeric suffix. The project is first saved and re-exported in a working folder to verify every attachment selection key and imported setup attachment. A changed or nullified selection stops the save before Main is updated. If the reviewed image subfolder is created by another process before saving, review again to choose a fresh name.

Uncheck **Save the new project beside Main** to create a separate output folder instead. That mode asks for a location outside the source folders and includes `Merged.spine`, the original Main images, the new image subfolder, and the import data and report. The mandatory image subfolder rule also applies to this mode.

The new `.spine` project is rebuilt through Spine's official export/import workflow. Editor-only state that is absent from exports cannot be preserved. Existing missing images in unselected Main skeletons are reported in the review and import report; missing images needed by the selected skeleton or animation block saving. Audio referenced by events is copied from each project's `audio/` folder when used. Ambiguous or unsupported data fails with an explanation instead of dropping keys.

## Format compatibility

Legacy **Spine 2.0 and 2.1** JSON and binary skeleton exports are supported alongside the existing 3.x and 4.x runtimes. Native 2.x animation behavior includes bone flips, IK, weighted meshes, and FFD. Related `.spine` projects can preview their accompanying exports as usual. Unversioned legacy JSON uses a clearly labeled 2.1 compatibility fallback; unversioned/`Dev` binary exports cannot be safely identified and remain unsupported. Reference coverage and archive-specific limitations are documented in [vendor/README.md](../vendor/README.md) and [tests/fixtures/README.md](../tests/fixtures/README.md). Original assets are never rewritten.

Supported playback versions: **Spine 3.0, 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8, 4.0, 4.1, 4.2, and 4.3**, for binary `.skel` and JSON exports. The app detects the export version from the file contents and loads its local runtime or compatibility adapter automatically. Converted JSON labels such as `3.8-from-4.0-from-4.1.24` select the target runtime (3.8) while preserving the full version label. Folder names do not determine the version. Switching folders or versions requires no setting changes or re-export. Previews work offline and do not launch the Spine editor. Unsupported or malformed files display an explanation instead of being sent to an incompatible parser.

Preview blending supports Normal, Additive, Multiply, and Screen with straight-alpha and premultiplied atlas textures. Textures are normalized to premultiplied alpha in GPU memory per atlas page (`pma: true` pages are not multiplied twice). Older Screen blending uses the corrected destination-color factor. The source atlas, textures, and skeleton blend settings are never rewritten.

Spine 3.8.75 JSON and binary exports receive best-effort preview support. The upstream runtime rejects this editor version because of known export bugs (https://github.com/EsotericSoftware/spine-runtimes/issues/2428). The version guards are relaxed while the standard data readers remain unchanged. Original version metadata is preserved and source files are never rewritten. Verified locally with lrsc502/lrsc532 JSON and the 233/228 binary exports; damaged files may still require re-exporting. Default playback skips zero-duration placeholders when animated clips are available.
