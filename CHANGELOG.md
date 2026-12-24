# Change Log

All notable changes to `homebridge-config-ui-x` will be documented in this file. This project tries to adhere to [Semantic Versioning](http://semver.org/).

## v5.31.1 (Pending Release)

### ⚠️ Login Turned Off: Set the Name You Open the UI With

- This is only for you if both of these are true:
  - You turned the login off (_Authentication_ is off in the settings).
  - You open the UI at a name with a dot in it that is not a home network name, such as `homebridge.fritz.box`.
- From this version, the UI refuses such a name while the login is off. This stops a web page on the internet from reaching your Homebridge through your browser.
- Nothing changes for you if you open the UI by its IP address (such as `192.168.1.20`), at a name with no dot (such as `homebridge`), or at a name that ends in `.local`, `.localhost`, `.lan`, `.home`, `.internal`, `.home.arpa`, `.localdomain` or `.test`.
- What to do, best before you update:
  1. Open _Settings_ > _Network_. If you have updated already, open the UI by its IP address to get there.
  2. Enter the name in _Reverse Proxy Hostname_, such as `homebridge.fritz.box`.
  3. Restart Homebridge.

### ⚠️ Update Info Widget Changes

- For users of the newer APT packages:
  - The _Update Info Widget_ now shows the package, in a row that expands to the versions of Homebridge, the Homebridge UI and Node.js inside it, as it does for the Docker image.
  - The row is closed at first. Click it to see the versions, or turn on _Expand APT Package Information_ in the settings of the widget.

### UI Changes

- fix(accessories): look up matter accessories consistently with the list (#3218) (@beitoshi)
- fix(accessories): fix problems with the camera live view on some platforms (#3222)
- fix(status): align the bridge status fields with the user's role (#3223)
- fix(accessories): ask again soon when a camera has no snapshot for its tile yet
- fix(plugins): Save on a plugin's custom UI keeps the value just typed. (#3229)
- feat(accessories): add outlet designs for more countries, including the us, europe and ireland
- fix(plugins): Save on a plugin's settings keeps a value just typed into a form the UI draws. (#3231)
- feat(accessories): talk through a camera from its live view (#3234)
- feat(config-editor): show the loaded backup date and time (#3219) (@mrclmrvn)
- fix(plugins): find the scoped plugin when searching for the old name of a renamed plugin
- fix(plugins): only show the scoped shield for plugins on the scoped list
- fix(plugins): show when a plugin needs a new maintainer
- fix(i18n): translate the camera talk messages
- fix(accessories): reload once after bridges restart, not once per bridge (#3235)
- feat(plugins): look for plugin bundles in one release per letter
- feat(status): show docker and apt packages with their versions inside, and update the apt package
- fix(matter): treat a child bridge with hap off as a child bridge, not an external (#3240)
- fix(status): centre the icon in the hap and matter code widgets when there is no code
- fix(status): keep the settings button of the updates widget clear of the docker and apt outline
- feat(status): open the docker image from its name in the updates widget, like the apt package
- fix(status): compare a docker image only with releases of its own kind
- fix(plugins): show the reason when an update needs a newer node.js, not a blank window (#3250)
- feat(plugins): show plugin check results, stars and downloads, and sort the search results
- feat(plugins): show the release notes of the skipped versions when updating (#3252)
- fix(plugins): show the right message when the release notes cannot be loaded
- fix(plugins): show an empty circle at each step not yet started when switching to a scoped plugin
- fix(ui): close the hint of a button after a tap on a touch screen
- fix(status): on synology, leave node.js updates to package center, not nodejs.org
- fix(status): on synology, do not ask users on node.js v22 to move to v24
- fix(accessories): end a camera view when its browser tab is closed after a change of page
- fix(i18n): follow the language of the browser again when the language is set to auto
- feat(accessories): open the extra controls of an accessory with shift + enter on a keyboard
- fix(ui): show where the keyboard focus is on close buttons, menus and the settings button of a tile
- fix(settings): restart homebridge once, not twice, when hap or matter is turned off
- fix(plugins): answer a search for a scope name like @homebridge-plugins, not fail with an error
- feat(plugins): a plugin that states liveConfig in its settings schema is saved without a restart prompt.
- fix(ws): keep trying to reconnect while the page is shown, not stop for good after 10 tries
- fix(i18n): tell screen readers which language the page is in, not always english
- fix(ui): name every dialog after its title for screen readers
- fix(plugins): offer to restart homebridge when settings on the main bridge changed (#3255)
- fix(ui): tell screen readers when a form field is not valid, not only show a red border
- fix(plugins): read the homebridge version from disk when npm cannot be reached
- fix(accessories): act once, not twice, when enter is pressed on an accessory tile
- fix(auth): give no token without a login to a request under a host name from the internet
- feat(users): ask for at least 8 characters in a new password
- fix(status): always show the docker image again, and let docker and apt packages expand (#3257)
- feat(status): show the apt package in the same way as the docker image
- fix(status): show the version of the docker image, not of the apt package inside it
- feat(plugins): add plugins page to browse and install plugins, in place of search and statistics
- fix(accessories): name every accessory tile for screen readers, and tap it with the space key
- fix(ui): say under a form field what is wrong, and keep the save button usable to show it
- fix(auth): show the refused host name error in the user's language, and keep it on the page
- fix(ui): raise the contrast of text to 4.5 to 1 in every theme, light and dark
- feat(status): show the system updates that are waiting, on apt package installs
- feat(i18n): lay the page out from right to left for hebrew
- fix(accessories): send only the position the user picks for a hap window covering (#3217) (@filiplh)
- feat(plugins): ask before closing a plugin's settings page with unsaved changes (#3230) (@n0rt0nthec4t)
- fix(accessories): show the name of a matter part once when it repeats the accessory name (#3260)
- fix(plugins): show radio buttons in plugin settings in dark mode, with space before the text
- fix(plugins): show the description of a list or group in plugin settings small and grey
- fix(settings): show a red border and a text under the scheduled restart field for a wrong value
- fix(settings): show and check the same limits for the matter port and the terminal buffer
- fix(settings): show under the homebridge port field when the port is out of range
- fix(ui): colour the menu row under the mouse again and show the open page's icon in light themes
- fix(logs): make red, blue and grey text readable on the dark log page, log widget and terminal
- fix(i18n): change to the language of the browser at once when auto is chosen in the language list
- fix(status): show the close button of the system updates window in the middle
- fix(accessories): send only the values the user picks with a slider

### Other Changes

- fix(hb-service): read the saved startup options more reliably (#3224)
- fix(server): give a child bridge with no port a new username and pin when it is reset
- ci: run the macos-26 jobs on our own runner when it is on
- chore: only warn about a missing icon in the build when font awesome does not have it
- fix(hb-service): on synology, always point update-node to package center, without a version
- fix(hb-service): rebuild the plugins in the storage folder too with `rebuild --all`
- ci: run the version script from this repo when publishing, not a downloaded one
- ci: give the workflow tokens read access only, except in the jobs that write a release
- ci: build the package in a job that cannot publish, and publish only the packed file
- ci: run pull requests from forks on github's macos-26 machine, not on our own runner
- test: check that every api route is admin-only, unless it is named as open to other users
- fix(hb-service): do not start homebridge when the ui failed to start and the service is about to exit
- fix(hb-service): check the node.js download against its checksum before update-node installs it
- fix(hb-service): download nssm.exe from one fixed release and check it against its checksum
- test: block the network in the backend tests, and give the plugin tests fake npm answers
- fix(hb-service): only pass a port number to the firewall command when the service is installed
- fix(auth): refuse a name, password or code that is far longer than any real one
- fix(ssl): give each self-signed certificate a serial number of its own
- build(ui): fail the build when the first-load bundle grows past 2.75 mb
- test: fail the coverage run when coverage drops well below where it is now
- perf(ui): send the ui files gzip-compressed, from copies made when the ui is built
- chore(accessories): remove an unused value from the matter door lock tile
- chore: check the server code for strict null errors, folder by folder
- fix(auth): answer 401, not a server error, when login is off and there is no admin user
- refactor: read the ui's own folder through one helper that checks it is set
- refactor(core): make the core folder and main.ts pass with strict null checks
- fix(backup): say that no file was sent when a restore request has none
- refactor(backup): make the backup folder pass with strict null checks
- refactor(child-bridges): make the child bridges folder pass with strict null checks
- refactor(kiosk): make the kiosk folder pass with strict null checks
- refactor(custom-plugins): make the custom plugins folder pass with strict null checks
- fix(status): give the network use for a socket request with no data, not an error
- refactor(status): make the status folder pass with strict null checks
- refactor(update-all): make the update all folder pass with strict null checks
- fix(accessories): ignore a control message for a hap service that names no characteristic
- refactor(accessories): make the accessories folder pass with strict null checks
- refactor(log): make the log folder pass with strict null checks
- refactor(config-editor): make the config editor folder pass with strict null checks
- fix(server): reset a bridge in full, and say so for ssl, when config.json has no ui block
- fix(server): answer 400, not a server error, when a bulk delete request has no list
- fix(server): say that no file was sent when a wallpaper upload has none
- refactor(server): make the server folder pass with strict null checks
- refactor(bin): make hb-service and its installers pass with strict null checks
- fix(platform-tools): answer 400, not a server error, for a log download with no log setting
- refactor(plugins): make the plugins folder pass with strict null checks
- refactor: say in the types where a node version, a run-as user or a homebridge path can be missing
- test: make the server tests pass with strict null checks
- refactor(platform-tools): make the platform tools folder pass with strict null checks
- chore: turn strict null checks on for the whole server, in place of the folder by folder check
- refactor(config-editor): move the config.json schema of the editor into its own helper file
- refactor(server): move the network and ssl code of the server service into their own files
- refactor(settings): move the search texts of the settings page into their own file
- refactor(settings): split the settings page into one component for each section
- refactor(plugins): move the npm and release notes code of the plugins service into their own files
- ci: stop and remove the homebridge service at the end of the hb-service check on macos
- refactor(plugins): remove the old fixArrays repair of lists inside lists in plugin settings
- test(backup): copy the sample plugins in the backup spec itself, so it also passes on its own
- chore(deps): dependency updates

### Homebridge Dependencies

- `@homebridge/camera-utils` @ `v4.0.2-beta`
- `@homebridge/hap-client` @ `v5.6.1-beta`
- `@homebridge/node-pty-prebuilt-multiarch` @ `v0.15.0`
- `@homebridge/plugin-ui-utils` @ `v2.3.1`

## v5.31.0 (2026-12-20)

### Highlights

- 🔎 A renovated accessories tab: search, filters, grouping, a room picker, labels and floors
- 📷 Camera snapshots on tiles, and a live view over WebRTC, including iOS 27 cameras
- 📜 Log text can be selected, with a filter by plugin
- 🔐 Logging out affects only this browser, with a new option to log out of all devices
- 🧭 Page buttons, menus and the status page layout now look and work the same way across the UI
- 🌍 Every language is fully translated

### UI Changes

- feat(accessories): search, filters, grouping, room picker, labels and floors (#3158) (@NorthernMan54)
- feat(accessories): camera snapshots on tiles, and a live view over webrtc (#3159) (@NorthernMan54)
- feat(accessories): ios 27 cameras, and a direct live view over webrtc (#3167) (@NorthernMan54)
- fix(auth): log out only this browser, and add a log out of all devices option (#3169)
- fix(accessories): stop relayed camera video staying black (#3175) (@NorthernMan54)
- feat(logs): selectable log text with a plugin filter, and terminal copy fixes (#3173) (@hjdhjd)
- feat(plugins): tile icon opens settings, and the author links to their page (#3174) (@hjdhjd)
- feat(accessories): use @homebridge/camera-utils for the camera live view (#3180) (@NorthernMan54)
- fix(ui): keep custom ajv keywords when form.ajvOptions is set (#3184) (@digvijay-555)
- fix(plugins): prevent menu overflow (#3170) (@dnicolson)
- feat(status): standardise status page submenu and move widget reorder into a modal
- fix(plugins): standardise plugins page buttons
- fix(ui): keep page header buttons on one line
- fix(logs): standardise logs page buttons
- fix(ui): remove the dots from the search text
- fix(accessories): standardise accessories page buttons and menus
- feat(accessories): add an appliances category
- fix(ui): link search buttons to their search bar only while it is open
- fix(ui): add tooltips to the settings, users and startup script header buttons
- fix(config-editor): standardise json config page buttons
- fix(ui): give the header dropdown menus one shared look
- fix(ui): stop header button tooltips covering the menu or bar they open
- fix(logs): remove the plugin filter count badge
- fix(accessories): stop the filter and sort menus widening or zooming out the page
- fix(status): keep the bridge status icons side by side when the name is long
- fix(settings): line the port overview rows up on the left on small screens
- fix(status): keep widget title icons at the right edge on phones when manage layout is off
- fix(plugins): open the plugin menu beside its button on iphone, not higher up the page
- fix(ui): stop an empty plugin settings list saving a blank item (#3194)
- fix(accessories): match the camera, kiosk and tablet screens to the rest of the ui
- feat(accessories): fold a room or group by clicking its name, as well as its arrow
- fix(accessories): keep the tile corner icons clear of the edge, as far in as from the top
- fix(accessories): make camera full screen work in an iphone home screen app
- fix(accessories): drop the extra gap under the last control in accessory windows
- fix(accessories): show the filter menu's show all and show fewer as menu rows
- fix(ui): translate the labels and messages that were still written in english
- fix(i18n): correct typos and grammar in the english strings
- fix(i18n): translate the strings still in english in every language
- fix(i18n): correct mistakes in the existing translations
- fix(plugins): show the child bridge start, stop and restart errors fully translated
- feat(accessories): start the camera live view from a button, with a snapshot until it plays
- feat(accessories): tap the camera video to start or stop it, and show icon-only video buttons
- fix(i18n): use taiwan wording and consistent punctuation in the zh-tw strings (#3203) (@tasict)
- fix(plugins): stop repeated settings clicks opening two settings windows (#3200) (@tasict)
- fix(i18n): use sentence case for the Report an Issue link text (#3204) (@dnicolson)
- fix(support): correct the hap-nodejs api link on the support page

### Other Changes

- test(accessories): start each accessories test on an idle machine (@NorthernMan54)
- chore: remove the CONFIG_UI_VERSION docker checks (@NorthernMan54)
- fix(server): stop homebridge before the ui restarts itself after an update
- ci: run the beta tests on fewer machines, with a validate result check (#3168)
- fix(plugins): include exact npm keyword matches in single-word searches (#3162) (@llKoull)
- chore(i18n): sync the language files and remove unused strings
- fix(hb-service): stop update-node and rebuild running as the wrong user on the apt package
- ci: replace the wiki discord notification action, which crashed on an edit summary
- chore(deps): dependency updates

### Homebridge Dependencies

- `@homebridge/camera-utils` @ `v4.0.0`
- `@homebridge/hap-client` @ `v5.6.0`
- `@homebridge/node-pty-prebuilt-multiarch` @ `v0.15.0`
- `@homebridge/plugin-ui-utils` @ `v2.3.1`

## v5.30.2 (2026-11-29)

### Highlights

- 📡 The accessories tab shows accessories that are not responding, with their HomeKit status
- 🪫 Accessory tiles show a low battery icon
- 📷 A camera shows as one tile, with its sound, motion sensor and doorbell, and its recording, operating mode and data stream services are hidden
- 🌀 Matter fans show on and off by their mode and speed, and write the two together
- 🧹 Matter controls are sent once and show on the part of the device they belong to, the room layout is saved for the signed-in user, and the page no longer adds another set of socket handlers on each visit

### UI Changes

- feat(accessories): show accessories that are not responding, with their HomeKit status (#3124, #3127)
- fix(auth): only serve and delete a wallpaper that is a plain image file name in the storage folder
- fix(auth): allow dev server origins only in development, so a site on port 8080 can't read a token
- fix(fs): keep a json file's mode and symlink when saving it, and remove the temp file on failure
- fix(auth): keep the token signing key private (0600), read it once, and never overwrite it
- fix(auth): keep the setup wizard closed when auth.json can't be read, and keep its users
- fix(auth): create auth.json readable by its owner only, as it holds password hashes
- fix(server): write tls private keys and pfx files readable by their owner only
- fix(accessories): save and load the room layout of the signed-in user, not the user a socket names
- fix(status): let only an admin save the shared dashboard layout, and refuse one that is not a list
- fix(ipc): ignore a null or malformed message from homebridge instead of crashing the ui process
- fix(accessories): wait for homebridge's accessoryInfoData reply when getting one matter accessory
- fix(plugins): stop the major update policy offering a beta of homebridge or the ui
- fix(plugins): check every version given to npm, and refuse cmd.exe characters on windows
- fix(accessories): never save an empty room layout from a modal left open after leaving the page
- fix(accessories): take the socket handlers off on stop, so each visit no longer adds another set
- fix(backup): leave the token signing key out, and restore none of the files a backup leaves out
- fix(backup): install only plugins with a valid name and version when restoring a backup
- fix(backup): keep old scheduled backups when today's fails, and never remove other instances' ones
- fix(backup): remove the temp folder of a backup upload that fails to extract
- fix(backup): free the restore slot when a restore fails part-way, and allow a config with no bridge
- fix(config-editor): keep saving when config.json has an older custom restart command
- fix(config-editor): save the hap and matter settings under the config lock, keeping other saves
- fix(config): start the ui without ssl, instead of not at all, when an ssl file is missing
- fix(terminal): ignore terminal input that is not text, which crashed the ui process
- fix(server): accept only a 12 hex digit id when reading one pairing, not a path
- fix(feature-flags): keep the hap bridge disable switch on for homebridge 3 and later
- fix(users): answer 400, not 500, when a password or 2fa field is missing, and require a password
- fix(auth): start a new user's session version at random, so a deleted user's token can't come back
- fix(auth): count logins still being checked toward the lockout, so a burst can't get past it
- fix(auth): take as long to refuse an unknown username as a wrong password
- fix(plugins): load the plugin list before a ui update reads its install path from it
- fix(plugins): cache npm's short version list apart from the full lookup, which needs the keywords
- fix(scheduler): restart a shared child bridge once, cancel every old job, and warn on a bad cron
- fix(config): read a session timeout typed as text as seconds, not milliseconds
- fix(config-editor): refuse a hap or matter switch with no true or false, which turned hap off
- fix(config-editor): refuse a whole config that is not an object, which was saved as an empty list
- feat(status): say matter failed to start on the dashboard code widget, in place of an empty box
- feat(plugins): say matter failed to start for a child bridge, not to restart to see the code
- fix(ui): use browser timer types instead of node.js ones, so a ui spec also builds on its own
- fix(login): say the account is locked for a while, or the ui can't be reached, not a wrong password
- fix(platform-tools): reboot or shut down the host only from a click, not again on back or reload
- fix(power-options): ask before restarting the operating system, as a shut down already does
- fix(ui): reload after an update on safari and firefox too, which showed a blank page
- fix(i18n): add the ten texts the ui uses that en.json lacked, and test that none are missing
- fix(plugins): take the install window's output listener off the socket and free its terminal
- fix(ui): take seven pages' socket listeners off when they close, so each visit no longer adds one
- fix(plugins): wait for an npm run to finish before the ui closes, so a restart never cuts it short
- fix(plugins): give npm 30 minutes, not 5, then kill it if needed so the queue moves on
- fix(terminal): end a socket's first shell when it starts a second, which got the same keystrokes
- fix(api): keep the reason a route gives for a 404, as json, not a bare not found
- fix(server): check cached accessory names before stopping homebridge, and skip a missing cache file
- fix(server): stop homebridge once, not twice, when resetting a bridge pairing
- fix(backup): save the ui block as config.json has it on an hbfx restore, not its start-up values
- fix(config-editor): put a plugin's blocks back where its first block was, not past other plugins
- fix(custom-plugins): pass on only request messages to a plugin's ui server, never junk or null
- fix(custom-plugins): answer a plugin's page when its cached accessories can't be read
- refactor(accessories): let the temperature and mired pipes take a missing value
- refactor(accessories): read hap tile values through typed helpers, ready for hap-client 5.4.1
- refactor(accessories): read hap control window values through typed helpers, for hap-client 5.4.1
- refactor(accessories): type the service-update handler as the list of services it gets
- fix(accessories): send a slider change made just before closing a control window
- fix(settings): save a setting typed just before leaving the page, instead of losing it
- fix(accessories): show a matter fan as on by its mode, and write the mode and speed together
- fix(plugins): remove a synology @eaDir folder before npm runs, which the check never did since 2020
- fix(accessories): clean up a socket that leaves during the first load, which stayed attached
- fix(log): clean up a socket that leaves while the log file is checked, which kept its tail listener
- fix(accessories): send a matter control once, not a second time when its reply is slow
- fix(accessories): show a control on one part of a matter device on that part, not the main tile
- fix(platform-tools): read hb-service startup settings that have no env block, not as empty
- fix(backup): restore none of the files a backup leaves out from an hbfx backup either
- fix(plugins): fail an npm run stopped at the time limit, which node-pty reports as exit code 0
- fix(status): say matter failed to start on the dashboard for the status homebridge really sends
- fix(custom-plugins): ignore a null or junk message from a plugin's ui server instead of crashing
- fix(auth): log out only for a 401 from the ui's own server, not from the weather widget's site
- fix(child-bridges): watch a socket once however often it asks, so each status update arrives once
- fix(status): keep the dashboard's status updates when the bridges widget is removed or re-made
- fix(update-all): keep the page's child bridge status updates when the update all window closes
- fix(status): keep a widget's resize and settings events working after the dashboard is unlocked
- fix(accessories): undo the accessory info edits when its window is closed with escape
- fix(plugins): take the json config window's monaco marker listener off when it closes
- fix(terminal): start a re-attached terminal again when its socket reconnects, not leave it silent
- fix(plugins): run npm on windows from a user folder with a ! or % in its name, as before
- fix(plugins): treat an empty version in a plugin update as latest again, not refuse it
- fix(auth): show a wallpaper uploaded with no file extension, saved as ui-wallpaper
- fix(auth): write a new signing key through a new temp file, so a leftover one can't make it 0644
- fix(server): make an existing tls key file private before writing the new key into it
- fix(auth): check at most two passwords at once, so made-up usernames can't fill the thread pool
- fix(server): survive a promise rejected with nothing, and end the ui only for a port error
- fix(accessories): write only a mode a matter fan has, from its mode list, with a new speed
- fix(accessories): put a matter fan window's switch back by its mode after a failed write
- fix(spa): read index.html on each request again, so a reload after a ui update gets the new one
- fix(terminal): end a socket's first shell even when two starts arrive at once
- fix(ui): add no socket listener for a page that has already closed, instead of throwing
- fix(login): say something went wrong for a server error, not that the ui can't be reached
- fix(plugins): keep a custom ui path inside its own plugin, not a folder whose name starts the same
- fix(platform-tools): fail a log download without colours when the read fails, not hang
- fix(server): keep the old wallpaper when an upload fails, writing the new one to a temp file first
- fix(backup): remove old scheduled backups of an older bridge username from the default folder
- fix(status): let only an admin drag the dashboard accessories, as only an admin's order is saved
- fix(plugins): save an update preference chosen just before the version window closes
- fix(plugins): read a beta changelog from the newest beta branch, not the last one by name
- fix(accessories): show a matter fan as on while its current speed is above 0, whatever its mode
- fix(plugins): on close, wait only for the npm run in progress and drop the queued ones
- feat(config): show the masked config in a read-only monaco editor on a big screen
- fix(config): drop the empty strip left of the line numbers in the config editor
- feat(config): show the secrets toggle as a lock icon, with the masking notice in its tooltip
- fix(logs): make the log and terminal scrollbar always visible and easy to grab on touch screens
- feat(settings): bind homebridge to a network interface by its ip address, not only its name (#3126) (@stalinCCCP415)
- feat(accessories): show a low battery icon on accessory tiles (#3149)
- fix(auth): accept only HS256 tokens (#3154) (@ofri-peretz)

### Other Changes

- ci: stop running the validate jobs on node.js v20
- ci: pin the wiki notification action to a commit and keep the npm publish token to the publish job
- build: stop publishing 134 source maps whose sources are not shipped, and 134 unused type files
- test: typecheck the server tests and ui tests in ci, and fix the six type errors it found
- build: stop publishing three build-only scripts, and fix the patches note in claude.md
- fix(hb-service): on stop, wait for homebridge to end before closing the ui, and never restart it
- fix(hb-service): only replace a config.json that is not valid json, never one that failed to save
- fix(hb-service): log to the console when the log file can't be written, instead of crashing
- fix(hb-service): trim the log safely when the size to keep is over the maximum, from a whole line
- fix(hb-service): trim the log at start-up too, so a service that restarts often still trims it
- fix(hb-service): on freebsd, install for the user who ran sudo when no --user is given
- fix(hb-service): ask before installing an odd node.js major (23, 25), as for any major not tested
- fix(hb-service): match update-node 22.1 to v22.1.x, not v22.19.0, and 2 to nothing, not v26
- fix(hb-service): show the log with hb-service view on macos, windows and freebsd
- ci: pin the third-party actions to a commit
- chore: add the homepage url to package.json
- chore: drop the stale maintainers field from package.json
- refactor(auth): import createGuardrails from otplib instead of the undeclared @otplib/core
- build: declare socket.io, whose Socket type the accessories service imports
- build: compile the server for es2024, which node 22 runs in full, instead of the moving esnext
- ci: name the labeler job labeler, not stale
- ci: fix the labeler comment that says alpha pull requests get the beta label
- fix(hb-service): never start homebridge from a restart timer that fires while hb-service stops
- docs(plugins): put the package queue's comment back on the queue, not on the npm time limit
- fix(hb-service): keep a config.json that starts with a byte order mark, instead of replacing it
- test(server): make the wallpaper delete test fail without its fix, using a file not config.json
- fix(hb-service): write homebridge output that never ends a line, instead of holding it for ever
- fix(hb-service): keep the newest part of the log for a maximum size of 0, not empty it
- fix(hb-service): append the kept log when trimming, so a line written meanwhile is not cut
- test(scheduler): check the old restart jobs on a copy, as the refresh empties the list in place
- fix(hb-service): keep config.json's owner when saving it as root, as sudo hb-service install does
- ci: name the release tag the upload-release-assets pin points at, v4.0.0, not the v4.0 branch
- test(i18n): find a missing key in a ternary, a helper call or a template, not only before translate
- fix: import types with import type, so each server file builds on its own as the swc dev server needs
- chore(dev): run the dev server through swc, so nest checks api data in dev as a release does
- ci: set release concurrency per job and branch, so a publish is never cancelled part-way (#3128)
- fix(auth): close a user's open sockets when the user is deleted or the session is revoked
- fix(terminal): leave a swipe past the first or last line to the phone, to scroll the page
- fix(plugins): match the start of words in the plugin search (#3138) (@emreocell)
- fix(plugins): show a plugin's first maintainer in the search, not github actions (#3146)
- test(ui): stop loading the app polyfills in the ui tests, which left them unchecked
- fix(accessories): hide a camera's recording, operating mode and data stream services
- feat(accessories): show a camera as one tile, with its sound, motion sensor and doorbell
- fix(accessories): accept an id saved before hap-client 5.4.1 in the accessory api (#3125)
- feat(server): add a web root setting, to serve the ui under a path behind a reverse proxy (#746)
- feat(matter): show left-over matter storage as stale bridges, and remove it with its plugin
- fix(server): return an empty list, not a 500, when the accessories or persist folder is missing
- chore(deps): dependency updates

### Homebridge Dependencies

- `@homebridge/hap-client` @ `v5.5.0`
- `@homebridge/node-pty-prebuilt-multiarch` @ `v0.15.0`
- `@homebridge/plugin-ui-utils` @ `v2.3.1`

## v5.30.1 (2026-11-13)

### Highlights

- 🛟 Ready for Node.js 26: once Node.js 26 is recommended, systems that can't run it won't be offered it or upgraded to it. macOS older than 13.5 is kept below Node.js 24, 32-bit systems stay on Node.js 22, Synology points to Package Center, and a Node.js installed by apt is no longer overwritten
- 🛑 Future-proofed Node.js updates: hb-service asks before installing a Node.js major version newer than this Homebridge release supports, so an old install can't jump straight to a version that breaks it
- 🧩 Custom plugin UIs can read the accessory room layout ([plugin-ui-utils 2.3.0](https://github.com/homebridge/plugin-ui-utils/releases/tag/v2.3.0))
- 🧾 The config editor no longer flags valid UI options as errors
- 📜 Log and terminal text is no longer cut off in Safari
- ⬆️ Updated Homebridge libraries: plugin-ui-utils 2.3.0

### UI Changes

- fix(config-editor): stop flagging valid ui options as errors, and match the server's default theme
- feat(custom-plugins): expose the accessory room layout to custom plugin uis (#3109)
- fix(logs): stop the log and terminal text being cut off at the right edge in safari (#3089)

### Other Changes

- docs: bring the readme's install list in line with the wiki
- fix(hb-service): keep update-node on node.js v22 on 32-bit systems
- fix(hb-service): keep node.js below v24 on macOS older than 13.5 (#3112)
- fix(hb-service): on synology, point update-node to package center
- ci: retry the release bundle install for longer, and fail clearly if npm never has it
- fix(hb-service): detect nodesource's deb822 file and an apt node.js in update-node (#3105)
- chore(deps): dependency updates

### Homebridge Dependencies

- `@homebridge/hap-client` @ `v5.4.0`
- `@homebridge/node-pty-prebuilt-multiarch` @ `v0.15.0`
- `@homebridge/plugin-ui-utils` @ `v2.3.0`

## v5.30.0 (2026-10-31)

### Highlights

- 🖥️ Updating the UI or Node.js is now less likely to fail ([node-pty 0.15.0](https://github.com/homebridge/node-pty-prebuilt-multiarch/releases/tag/v0.15.0))
- 🔐 Secrets stay hidden: the config preview masks common secrets by default, and generated plugin settings forms mask secret fields
- 🧩 Better support for plugins published from a monorepo
- 📜 Downloading the colored log no longer stalls on Node 24.22+ and 26.9+
- 🔌 Child bridge and Matter ports are now picked so they don't clash with the external accessory range or with HAP ports
- 🛠️ Installing on macOS and registering the Windows service now work when paths contain spaces
- 💡 Accessory fixes: light controls no longer undo a dragged brightness, and saved names no longer collide between outlets on the same accessory
- 🔒 Uploading an SSL certificate (key/cert or PFX) no longer hangs
- ⬆️ Updated Homebridge libraries: hap-client 5.4.0 and plugin-ui-utils 2.2.7

### UI Changes

- fix: add crossorigin attribute to manifest link for when using cf tunnels (#3005) (@Macleykun)
- chore(status): drop the unused tooltip import from the bridges widget
- fix(i18n): correct Korean plugin verification messages (#3007) (@chazepps)
- fix(accessories): stop saved names colliding between separate outlets on the same accessory (#3009) (@msrivas-7)
- fix(i18n): translate untranslated and outdated Spanish strings (#3044) (@AxelDreemurr)
- fix(config-editor): pair accessory blocks by child-bridge username (#3032) (@tbaur)
- fix(login): focus the 2fa code box after render, not on a timer (#3082) (@tbaur)
- fix(plugins): pick child bridge ports outside the external accessory range (#3081) (@tbaur)
- feat: preview config with common secrets masked by default (#3011) (@msrivas-7)
- feat(plugins): mask secret fields in generated plugin forms (#3013) (@msrivas-7)
- fix(accessories): stop the light controls undoing a dragged brightness or a later power press (#3017) (@msrivas-7)

### Other Changes

- ci: fail pull requests that target latest instead of the beta branch (@NorthernMan54)
- test: give the status tests a longer timeout on windows arm64
- fix(hb-service): quote paths with spaces when registering the Windows service (#3037) (@xLarry)
- ci: improve beta release notes and workflow summaries (#3004)
- ci: test hb-service from the packed package, so npm install errors are caught (#3023)
- feat(plugins): add better support for plugins in a monorepo (#3045) (@rygine)
- ci: update github actions to their latest versions (#3071)
- fix(hb-service): stop the macos installer failing when npm's path has spaces or shell characters (#3026) (@smitty078)
- chore(deps): dependency updates + code fixes
- fix(accessories): tell hap-client our bridges, so a stranger's refused pin is a debug line (#2979)
- fix(server): consume multipart file streams in ssl keycert/pfx upload (#3067) (@aashishvanand)
- fix(plugins): pick matter ports at random, skipping ports written as text and hap ports
- fix(auth): log when a guarded route gets no bearer token (#3070) (@tbaur)
- fix(hb-service): stop the colored log download stalling on node 24.22+ and 26.9+ (#3083) (@hjdhjd)
- chore: split the test scripts into test:server and test:ui, with test running both

### Homebridge Dependencies

- `@homebridge/hap-client` @ `v5.4.0`
- `@homebridge/node-pty-prebuilt-multiarch` @ `v0.15.0`
- `@homebridge/plugin-ui-utils` @ `v2.2.7`

## v5.29.0 (2026-08-31)

### Highlights

- 🚀 New: update Homebridge, the UI and your plugins all in one go, with a single restart at the end (beta)
- 🩹 Matter fixes: accessory status keeps updating after a Homebridge restart, lights switch on properly when only brightness is set, and thermostat limits can reach 0°
- 💾 Restoring a backup works again from both the setup wizard and the .hbfx uploader
- 🔐 Signing out, session expiry, and refused token refreshes now affect only the browser they happen in, instead of logging out every device on the account
- ✅ The Homebridge v2 readiness check now judges plugin support correctly and can skip the modal when everything is compatible
- ⚙️ Many smaller reliability fixes across accessories, the terminal, child bridge restarts, the config editor, and the dashboard

### UI Changes

- fix: custom ui canvas follows theme changes (#2977) (@hjdhjd)
- fix(plugins): run package updates one at a time, and hold the ui self-restart until they finish
- fix(settings): subscribe to the hbfx upload events so the restore can actually start
- fix(settings): re-enable the reset button when a full bridge reset fails
- fix(status): detect homebridge v2 by major version rather than a string prefix
- fix(status): respect the update policy for the v2 readiness button in the docker layout
- fix(status): use semver to judge plugin homebridge v2 support instead of a prefix match
- fix(status): reset the all-plugins-supported flag when the v2 plugin list reloads
- fix(status): let skip-if-compatible skip the v2 modal when all plugins support v2
- fix(auth): correct the two factor code field name in the login type
- fix(restart): detach the status listener when leaving the restart page
- fix(plugins): track config block validity by block id so removals keep the right state
- fix(ui): keep restarting the remaining child bridges when one restart fails
- fix(status): keep chart history within the configured number of points
- chore(settings): remove the legacy ssl form controls superseded by the ssl modal
- chore(settings): remove leftover debug scaffolding from the search filter
- chore(settings): remove the unreferenced settings support modal
- fix(i18n): register the missing finnish locale data
- fix(plugins): translate the deconz and hue dump file button labels properly
- fix(accessories): allow zero degree setpoint limits on the matter thermostat modal
- fix(status): show the metric widget spinners until the first data arrives
- chore(status): drop the unused lock layout callbacks from the widget visibility modal
- chore(ui): drop the unrendered cta fields from the confirm modal
- fix(platform-tools): give the shutdown page its own error message
- fix(accessories): translate the hap air quality labels like the matter ones
- chore(ui): correct the server time warning threshold in the settings service comment
- fix(accessories): clamp colour temperature before converting it to a tile colour
- fix(ui): tolerate a null acknowledgement on websocket requests
- chore(accessories): rename the misleading mobile flag to layout locked
- fix(ui): show zero seconds as 0s in the duration pipe instead of nothing
- fix(settings): recheck the ssl form when a field is edited
- fix(status): set the chart history length before the first metric fetch
- test(ui): add unit tests for the angular ui
- fix(config-editor): offer vietnamese in the guided ui language setting
- chore(i18n): take the shell language list from the supported locales table
- fix(i18n): format dates and numbers for the language the user chose
- fix(settings): reload after a language change so the new date and number formats apply
- fix(setup-wizard): authorise the restore requests so restoring a backup works again
- fix(accessories): reject a room name that is only spaces
- fix(accessories): do not label a zero colour temperature reading as infinity kelvin
- fix(accessories): link lock management to its mechanism on the first accessory payload
- fix(platform-tools): recover the terminal when reconnecting after the socket has dropped
- fix(status): actually clear the node version cache when the update policy changes
- fix(accessories): ignore the mouse events ios replays for the full 300ms after a touch
- fix(auth): sign out this browser only when a token refresh is refused (#2981) (@lidonius1122)
- fix(schema-form): make the `dynamicDefaults` keyword generate values again (#2606)
- feat(update-all): update hb, ui and plugins at once

### Other Changes

- ci: label fork pull requests and rename the pr-labeler caller job (#2984) (@tbaur)
- ci: map pr-labeler branch prefixes to the repo's existing labels
- chore(lint): ignore the angular cache created by ui builds run from the repo root
- fix(settings): report a failed setting write instead of carrying on as if it saved
- chore(settings): drop the unreachable catch after the restart flag is set
- fix(plugins): cancel the raw json editor deferred validation when the modal closes
- fix(auth): reject revoked refresh sessions (#2980) (@NorthernMan54)
- fix(accessories): keep the default room checkbox disabled state and its submitted value in step
- fix(auth): log a refused session refresh, and drop the routine ones to debug
- fix(auth): clear the session cookies on logout even when the revocation write fails (#2981)
- fix(auth): sign out only this browser when a session ends from inactivity
- fix(plugins): keep the stable update when the requested dist-tag is missing (#2983) (@tbaur)
- fix(settings): stop the remove-accessories scroll timer outliving its modal
- test(ui): inject the terminal, file saver and socket so the specs stop relying on module mocks
- chore(dev): restart the watch server when the ui updates itself
- fix(ui): keep retrying the first settings load instead of showing a blank page
- fix(accessories): write onOff as well when a matter light is turned on through a level write
- fix(accessories): re-arm matter monitoring after homebridge restarts (homebridge/homebridge#3993)
- chore(deps): dependency updates, update nest to v12

### Homebridge Dependencies

- `@homebridge/hap-client` @ `v5.3.0`
- `@homebridge/node-pty-prebuilt-multiarch` @ `v0.14.1`
- `@homebridge/plugin-ui-utils` @ `v2.2.6`

## v5.28.0 (2026-08-16)

### Highlights

- 💡 Better Matter support, including smarter controls for lights, thermostats, blinds, smoke/CO alarms, and child bridges
- 🔎 Plugin search now clearly shows whether plugins support HAP, Matter, or both
- 🔐 Stronger security for logins, sessions, plugin UIs, terminals, and child-bridge controls
- 🖥️ Added Node.js 26 and Windows ARM support
- 🛠️ Fixed accessory updates freezing across multiple browser tabs
- 🔌 Improved plugin installation, updating, reconnection, and restart handling
- ⚙️ Various reliability fixes for the config editor, dashboard metrics, CPU temperature reporting, and UI self-updates

### UI Changes

- fix(ui): keep status widget values and units on one line (#2913) (@tbaur)
- feat(settings): support HAP `disableIdentifyingMaterial` option (#2924) (@naterator)
- feat(plugins): detect the supports-matter keyword on plugins
- fix(plugins): re-establish custom ui sessions on socket reconnect (#2931) (@hjdhjd)
- feat(plugins): show commissioned matter fabrics on child bridges
- fix(settings): return metrics and package path settings in env (#2934)
- fix(status): skip metrics collection when monitoring is disabled (#2934)
- feat(status): show message on widgets when metrics monitoring is disabled (#2934)
- feat(plugins): default new child bridges to matter without hap for matter-only plugins (#3975)
- feat(plugins): show hap and matter support icons when searching for plugins
- chore(ui): remove beta badges from graduated features
- feat(plugins): hide the hap options on child bridges for matter-only plugins (#3975)
- fix(plugins): keep the running homebridge version when a second install is found (#2897)
- Update NodeJS Version checker for NodeJS 26 (#2938) (@NorthernMan54)
- fix(plugins): offer the restart after a first-time plugin config, even when the child bridge is declined (#2946) (@BKeyport)
- fix(plugins): even up the space either side of the hap and matter icons on the child bridge sections
- feat(ui): render github style alerts in markdown, instead of showing the raw marker
- feat(accessories): only offer the thermostat modes a matter device actually has
- feat(accessories): only offer the colour controls a matter light actually has
- feat(accessories): add a tilt control for matter window coverings that support it
- feat(accessories): add tilt controls for hap window coverings that support them
- fix(accessories): announce a matter co-only alarm as a carbon monoxide sensor, not a smoke sensor
- feat(accessories): show the smoke or co face on a matter alarm that only senses one of them
- fix(accessories): stop a matter light with no hue support painting its tile icon grey
- fix(accessories): read and drive the tilt on a matter covering that only tilts
- fix(accessories): paint an unsaturated bulb white rather than grey, on both hap and matter
- fix(ui): sanitise rendered markdown to prevent stored XSS
- feat(log): let admins restrict the Homebridge log to administrators
- fix(status): support degrees as well as millidegrees in the configured cpu temp file (#2966) (@lidonius1122)
- fix(plugins): find the running Homebridge when it is installed outside the scanned paths (#2897) (@lidonius1122)
- fix(logs): restore the injection context before the logs guard delegates, so the page loads

### Other Changes

- chore(deps): dependency updates
- chore(deps): add node 26 support and bump node-pty (#2916) (#2930) (@NorthernMan54)
- ci: validate and release against node 26 (#2917) (#2918) (@NorthernMan54)
- fix(plugins): pass allow-scripts to plugin installs (#2921) (@bcomnes)
- fix(plugins): only pass allow-scripts to global installs
- fix(plugins): honour the beta preference when a stable update is also available
- feat: add windows arm support (#2927) (@NorthernMan54)
- fix(deps): bump `@fastify/static` to v10 (security)
- fix(ci): resolve intermittent backup test timeouts in validate.yml (#2933)
- feat(auth): always return temp. units in settings
- fix(plugins): only warn about skipped install scripts when one would actually be skipped
- fix(build): copy the monaco chunks renamed in v0.56, so the json config editor is not a blank page
- fix(deps): bump `@homebridge/hap-client` to v5.1.1 so child bridges sharing a hostname are discovered (#2936)
- fix(test): reset the accessory layout so the default-room test passes on repeat runs
- Fix for CSP Errors (#2960)
- fix(security): stop a caller-supplied origin reaching the plugin ui script tag and csp (reported by @yowie)
- fix(plugins): always use the ui installation that is actually running
- fix(child-bridges): require admin to start/stop/restart a bridge over websocket
- fix(terminal): restrict persistent-session HTTP endpoints to admins
- fix(auth): make first-user setup atomic against concurrent requests
- fix(auth): pin the plugin-UI cookie guard to this instance
- fix(server): set frame-ancestors to block clickjacking of the UI
- fix(auth): hash passwords at OWASP work factor with transparent upgrade
- fix(auth): throttle failed logins to stop credential and 2FA brute force
- fix(auth): revoke tokens when a user is deleted, demoted or changes password
- fix(ws): send the session token in the handshake payload, not the query string
- fix(server): drop 'unsafe-inline' from the app's script-src
- fix(auth): hold the access token in memory instead of localStorage
- test(status): stop the dashboard e2e tests clobbering the dev storage layout
- fix(custom-plugins): allow plugin UI webfonts from the dev server origin
- chore(build): stop copying monaco's unused json language sources
- fix(plugins): cancel the pending ui self-restart when the module is torn down
- fix(test): stop the plugin update tests firing the real ui restart
- feat: replace plugin ui session cookie with short-lived single-use tickets (#2972) (@NorthernMan54)
- fix(test): poll for the tailed log lines instead of sleeping, so a slow runner cannot fail the job
- fix(users): refuse to demote the only admin, matching the existing delete protection
- fix(config-editor): create the ui platform block on demand instead of crashing when a config has none
- fix(accessories): stop a malformed accessory-control message taking down the ui process
- fix(accessories): reject a non-numeric characteristic value instead of sending NaN to homebridge
- fix(terminal): stop one client's disconnect muting the exit notice of every other terminal session
- fix(accessories): share one characteristic monitor so a second tab no longer freezes live updates in the first
- fix(config-editor): run the targeted config mutations inside the file lock so concurrent saves cannot clobber each other
- fix(scripts): make the ui self-update rollback actually restore the previous version on failure
- fix(scripts): import esm plugins via a file url so alias extraction works on windows
- fix(scripts): wait for the alias message to flush before the extract child exits
- fix(test): restore the shared test storage directory after a run, so the suite stops clobbering dev state
- refactor(plugins): extract a restart-free package update path shared by single updates and update all
- fix(auth): let a plugin authenticate as a service, instead of every self-minted token now failing
- fix(accessories): send each child bridge its own pin, so its accessories are not hidden (#2936)

### Homebridge Dependencies

- `@homebridge/hap-client` @ `v5.2.0`
- `@homebridge/node-pty-prebuilt-multiarch` @ `v0.14.1`
- `@homebridge/plugin-ui-utils` @ `v2.2.5`

## v5.27.0 (2026-07-19)

### UI Changes

- feat(accessories): show live power on matter outlet tiles

### Other Changes

- chore(deps): dependency updates
- fix(plugins): drop the npm_config_unsafe_perm env var from npm spawns (#2891)
- feat(plugins): pass plugin-declared allow-scripts to npm 12 installs (#2909)

### Homebridge Dependencies

- `@homebridge/hap-client` @ `v5.1.0`
- `@homebridge/node-pty-prebuilt-multiarch` @ `v0.13.1`
- `@homebridge/plugin-ui-utils` @ `v2.2.5`

## v5.26.0 (2026-07-18)

### UI Changes

- fix(auth): mint `hb-session` on bootstrap so custom plugin UIs work after mid-session upgrades (#2893) (@tbaur)
- fix(plugins): improve child bridge disabled save button state (#2892) (@khiscott)
- fix(status): show warning on update widget when multiple hb installs found (#2897) (@aguynamedjoetoo)
- fix(auth): await bootstrap `tokenReady` in auth/admin guards so `hb-session` is minted before custom plugin UIs can open (#2893) (@tbaur)
- feat(settings): support matter `disableIpv4` option from homebridge v2.2.0
- fix(auth): distinct log messages per token-refresh reason (bootstrap vs admin-guard vs session extension) (@tbaur)
- fix(config-editor): read from the plain-text editor when it is active
- fix(restart): detach status listeners so restart pages can't re-toast after navigation
- fix(schema-form): compile field pattern validators with the unicode flag to match ajv (#2904)
- chore(deps): remove unused `@angular/platform-browser-dynamic`
- i18n: updates to the `zh-tw.json` language file (#2949) (@rncchen)
- fix(i18n): correct ozone formula across all locales (#2950) (@rncchen)
- i18n: credit rncchen for the traditional chinese translation

### Other Changes

- fix: remove unsupported npm flag `--unsafe-perm` (#2891)
- fix(main): serve hashed static assets with immutable long-lived caching (#2902)
- chore(deps): dependency updates
- fix(status): always honour configured cpu temp file over auto-detection (#2896) (@TNOTA)

### Homebridge Dependencies

- `@homebridge/hap-client` @ `v5.1.0`
- `@homebridge/node-pty-prebuilt-multiarch` @ `v0.13.1`
- `@homebridge/plugin-ui-utils` @ `v2.2.5`

## v5.25.0 (2026-07-15)

### UI Changes

- i18n: updates to the `uk.json` language file (#2883) (@xrust83)
- fix(ui): validate session timeout fields individually (#2885) (@dnicolson)
- feat(accessories): allow exposing HAP switches/outlets as speakers
- refactor(status): migrate weather widget to httpResource
- fix(acc-control): prevent hap/matter icons wrapping on mobile
- fix(plugins): restore lost confirm_disable_setting_override translation
- fix(status): reload dashboard layout if first connect ack is dropped
- fix(plugins): custom ui fixes (#2847) (@NorthernMan54)
- fix: add missing `AdminGuard` to `GET /api/server/pairing` (#2879) (@NorthernMan54)
- fix: handle invalid nested `/api/config-editor/ui` keys as `400` (#2881) (@NorthernMan54)
- fix(auth): send credentials on auth requests so the hb-session cookie is stored
- fix(server): derive ssl public key from pem for `@types/node` v26 compatibility
- fix(ui): remove stale terminal socket listeners on destroy
- fix(plugins): resolve `savePluginConfig()` ack so custom ui saves no longer hang (#2869)
- fix(plugins): remove stale custom ui socket listeners on destroy (#2873)
- refactor(hb-service): level-based logger — `hb-service run` now writes level tags like `[INFO]` and `[VERBOSE]` into `homebridge.log` (#2874) (@mpatfield)
- feat(log): strip and colorize hb-service level tags in the log stream (#2875) (@mpatfield)
- refactor(log): downgrade noisy log messages to debug (#2876) (@mpatfield)
- fix(plugins): allow `unsafe-eval` in the custom ui csp so eval-based frameworks work again (#2873)
- chore(matter): type the gas concentration clusters
- feat(matter): add generic switch, valve, pump and ac tiles

### Other Changes

- chore: added `deprecate-past-pre-releases` workflow (@NorthernMan54)
- chore: change security report email addresses (@NorthernMan54)
- chore(deps): dependency updates
- chore(deps): upgrade angular 21 to 22
- chore: update `SECURITY.md` (@NorthernMan54)
- chore: update claude and copilot reference files
- chore: update `actions/checkout` to `v7`
- chore(deps): update @types/node to v26, patch thread-stream

### Homebridge Dependencies

- `@homebridge/hap-client` @ `v5.1.0`
- `@homebridge/node-pty-prebuilt-multiarch` @ `v0.13.1`
- `@homebridge/plugin-ui-utils` @ `v2.2.5`

## v5.24.0 (2026-05-31)

### UI Changes

- chore: migrate v4-style font awesome icons to v6 syntax
- fix: linking accessory to shared child bridge fails protocol guard
- fix: restore autofocus on username field at login page load
- feat: add toolbar with search/download/clear to Homebridge Logs widget
- fix(accessories): add screen reader live regions to HAP sensor tiles (@rfiorentino1)
- fix(accessories): add ARIA labels, live regions, and keyboard handlers to HAP/matter tiles (@rfiorentino1)
- fix(plugins): improve screen reader support in plugin card, manage, uninstall, config modals (@rfiorentino1)
- fix(plugins): include plugin name in info button label and convert donate anchor (@rfiorentino1)
- chore(i18n): translate new plugin a11y labels (@rfiorentino1)
- fix(status): add aria-hidden to icons and convert anchors to buttons in dashboard widgets (@rfiorentino1)
- fix(layout): mark active sidebar item and hide decorative icons (@rfiorentino1)
- fix(settings): hide decorative icons and group backup actions for screen readers (@rfiorentino1)
- fix(a11y): improve screen-reader announcements for xterm and plugin install completion (@rfiorentino1)
- fix(plugins): tighten screen-reader coverage for plugins page and bridge modal (@rfiorentino1)
- fix(status): tighten screen-reader coverage for status widgets (@rfiorentino1)
- fix(logs): wire search button aria-expanded + hide decorative toolbar icons (@rfiorentino1)
- fix(settings): wire search button aria-expanded + hide redundant row labels (@rfiorentino1)
- fix(accessories): apply switch a11y pattern to matter on/off variants (@rfiorentino1)
- fix(status): add screen-reader expand/collapse to terminal widget (@rfiorentino1)
- fix(plugins): announce install/uninstall/update progress to screen readers (@rfiorentino1)
- fix(plugins): tighten xterm screen-reader behaviour in plugin-logs modal (@rfiorentino1)
- fix(status): announce bridge restart completion to screen readers (@rfiorentino1)
- fix(settings): make restart-required toast keyboard accessible (@rfiorentino1)
- fix(status): add keyboard-driven widget reorder mode (@rfiorentino1)
- fix(accessories): extend a11y pattern to 9 remaining matter types (@rfiorentino1)
- fix(login): hide decorative icons from screen readers
- fix(setup-wizard): tighten icons and convert restore-backup anchor to button
- fix(support): hide decorative icons and add keyboard activation to section headers
- fix(accessories): hide decorative icons from screen readers
- fix(users): hide decorative icons and make 2FA copy button accessible
- fix(power-options): hide decorative power-off icon from screen readers
- fix(accessory-info): make copy buttons accessible
- fix(plugins): hide decorative icons across plugin and shared modals
- fix(settings): add keyboard activation to collapsible section headers
- fix(spinner): announce loading state to screen readers
- fix(layout): use buttons for sidebar items and trim duplicate menu announcements (@rfiorentino1)
- fix(status): announce bridge rows as one button with status + matter + restart (@rfiorentino1)
- fix(status): announce matter state on all rows when matter support is enabled (@rfiorentino1)
- fix(status): drop duplicate text and widget-name announcements in show/hide widgets modal (@rfiorentino1)
- fix(a11y): hide xterm helper textarea from screen readers on read-only terminals (@rfiorentino1)
- fix(plugins): drop redundant plugin name from info button aria-label (@rfiorentino1)
- fix(layout): announce active sidebar item as "current page" (@rfiorentino1)
- fix(lint): restore HTML comments and silence false `spaced-comment` rule
- fix(a11y): use real <button> for collapsible disclosure sections (settings, support)
- fix(plugins): drop shell-injection vector in `cleanNpmCache`
- fix(backup): block path-traversal and symlink entries in restores
- fix(backup): reject concurrent restore uploads via a singleton slot
- fix(installer): validate `--user` before writing sudoers entries
- fix(installer): switch Win32 nssm/sc to `execFileSync` arg arrays
- fix(auth): reject JWTs with stale `instanceId` (except live wizard)
- fix(auth): enforce `instanceId` check on WS + WS-admin guards
- fix(auth): tighten route guards on auth/setup/admin transitions
- fix(plugins): flip `hasInstalledPlugins` flag locally on first install
- fix(auth): re-decode user payload on session refresh
- fix(routing): cancel route activation when a resolver fails
- fix(ws): repair socket cache lifecycle and token rotation
- fix(plugins): guard restart modal against missing `affectedBridges`
- fix(status): only apply dashboard layout on first connect
- fix(users): clear stale `matchPassword` error when mismatch resolves
- fix(users): case-insensitive duplicate-username form validation
- fix(config-editor): sync Monaco model on save and dispose on destroy
- fix(accessories): write new rooms reference on inner services reorder
- fix(config-editor): write `config.json` atomically
- fix(config-editor): treat restart-info IPC as best-effort
- fix(plugins): cache npm-managed plugin list until after npm exits
- fix(config-editor): gate writes on bootstrap migration completion
- fix(child-bridges): send the correct IPC event from Start
- chore(setup-wizard): remove dead duplicate /backup gateway
- fix(ipc): de-duplicate restartHomebridge SIGKILL timers and listeners
- fix(log): scope the tail-ending flag per client
- fix(custom-plugins): make custom-UI cleanup idempotent
- fix(server): require admin to PUT /server/restart
- fix(auth): reserve OTP cache slot before verifying
- fix(installer): await start() in macOS / Windows restart()
- fix(installer): harden macOS install command
- fix(installer): fix FreeBSD rc script for custom service names
- fix(hb-service): cork log stream around truncate sequence
- fix(hb-service): validate plugin version and use execFileSync for CLI install
- fix(backup): re-register scheduled backup cron when the toggle changes
- fix(toast): centralise error toasts on a shared helper
- fix(server): allowlist restart/shutdown commands and use spawn-array
- fix(fs): serialise JSON mutations through a shared JsonFileStore
- fix(plugins): translate install/update toast template
- fix(accessories): show lightbulb modal when adaptive lighting is absent
- fix(config-editor): reject prototype-chain keys in UI property patch
- fix(plugins): strip secret-shaped env vars from npm spawn
- fix(backup): write `config.json` atomically during restore
- fix(plugins): build plugin-list caches in locals before swapping refs
- fix(ipc): clean up `requestResponse` listener when `sendMessage` throws
- fix(scheduler): catch and log rejections from fire-and-forget cron callbacks
- fix(accessories): route Matter IPC replies through a single shared dispatcher
- fix(accessories): short-circuit accessory loads after client disconnect
- fix(backup): only self-kill the UI after Homebridge SIGKILL is delivered
- fix(plugins): reject dynamic schema paths that escape `storagePath`
- fix(status): skip post-unsubscribe emit on disconnected stats clients
- fix(plugins): validate plugin version regex on install/update DTO
- fix(accessories): drop double-subscribe in lock-mechanism slider
- fix(accessories): keep live-update streams alive across reloads
- fix(auth): global HTTP 401 interceptor triggers clean logout
- fix(auth): invalidate token cache on cross-tab storage events
- fix(layout): block ESC on version-mismatch and restart-required modals
- fix(terminal): defer xterm FitAddon.fit() to next tick inside modals
- fix(setup-wizard): reject oversized backup archives in the file picker
- fix(settings): reject oversized wallpaper uploads in the file picker
- fix(settings): bind HAP/Matter toggle valueChanges to component lifecycle
- fix(setup-wizard): tie post-restore poll interval to component lifecycle
- fix(plugins): bind manage-version update-pref subscribe to component lifecycle
- fix(terminal): strip stacked socket listeners on terminal remount
- fix(layout): tear down the app namespace socket on layout destroy
- fix(restart): bind reconnect handler in RestartComponent to lifecycle
- fix(schema-form): track `lastDataReference` on the internal-change skip path
- fix(config-editor): prompt before navigating away with unsaved changes
- fix(accessories): surface a warning toast when the accessory cache fails to load
- fix(users): surface errors when the users list fails to reload
- fix(custom-plugins): fall back to en.json when locale require() fails
- fix(routing): reload the app on chunk-load failures after a deploy
- fix(auth): clamp inactivity timer to the setTimeout 32-bit ms limit
- fix(layout): throttle reconnect-driven checkToken to dampen restart storms
- fix(config-editor): drop hard-coded `restartRequired` field from restart-info response
- fix(setup): use `crypto.randomInt` for HomeKit PIN and bridge username
- fix(server): validate cache file name on delete-cached-accessory endpoints
- fix(config-editor): sort config backups by numeric timestamp
- fix(ipc): log when SIGTERM/SIGKILL delivery to Homebridge is refused
- fix(hb-service): cache `isAvahiDaemonRunning` result for the install session
- fix(installer): skip `chmod a+x` on Linux start when already executable
- fix(auth): throw `WsException` on WS guard auth failure
- fix(backup): return `+1` from scheduled-backups sort comparator
- fix(hb-service): line-buffer Homebridge stdout/stderr to prevent log interleave
- chore(terminal): drop per-byte debug logs from terminal service
- fix(custom-plugins): attach custom-UI request handler before cleanup listeners
- fix(ws): cap socket.io reconnect attempts and delay
- fix(status): surface dashboard init errors as a toast
- fix(layout): clean up color-scheme and sidebar resize listeners on destroy
- fix(config-editor): guard `_bridge?.username` before `.toUpperCase()`
- fix(login): default empty `target_route` to `/`
- fix(i18n): persist selected language to bootstrap before server settings
- fix(auth): clear expired stored token quietly on bootstrap
- fix(auth): cap the noauth-mode auto-reload retries per session
- fix(auth): expose `tokenReady` so loginGuard waits for stored-token load
- fix(settings): use `*` target origin for theme postMessage to plugin iframes
- fix(status): use `setInput()` for the widget signal input on dynamic widgets
- fix(config-editor): add plain-text editor option for screen reader users (@rfiorentino1)
- fix(toast): announce each toast once for screen readers
- feat(plugins): hide child bridge set-up per plugin
- fix(search): focus the search input when opening the search bar
- fix(accessories): skip matter ipc when matter isn't configured
- fix(status): show all update-info tiles immediately on load
- fix(log): release the tail-log guard on early exits so logs aren't blank after navigating
- feat: allow disabling both HAP and Matter on main and child bridges
- feat(matter): allow disabling natter in place, preserving commissioning
- fix(toast): rework restart-required toast into a shared, keyboard-accessible component
- fix(accessories): hide eve history service exposed by hap-client v5
- fix(accessories): re-render tile immediately after editing custom type
- fix(a11y): announce disclosure state on schema-form sections and docker widget (@rfiorentino1)
- fix(accessories): gate first matter accessories load on core monitoring ack
- feat(accessories): show current consumption on outlet-compatible hap tiles
- feat(plugins): use new font-awesome `venmo-v` icon for donate modal
- fix(status): add screen-reader-only collapse to homebridge logs widget (@rfiorentino1)
- fix(plugins): drop duplicate aria-label on plugin actions dropdown menu (@rfiorentino1)
- feat: support nested hap config and externalsOnly mode
- fix(ui): show plugin JSON config option on mobile
- fix(ui): preserve child bridge config when saving plugin settings

### Other Changes

- chore: drop `lodash` from backend deps
- chore: replace `ngx-md` with a small in-house markdown component
- enable dependabot for dependency and github-action updates (#2811) (@NorthernMan54)
- chore: register only the `chart.js` components the widgets use
- chore: replace 168kb homebridge logo `svg` with 10kb `webp`
- chore: subset font awesome fonts to icons used in the ui
- chore: patch `@ng-formworks` to import `lodash-es`
- chore: replace `emoji-js` with a generated short-name lookup
- chore: small fix in deprecate-past-releases workflow
- chore: add some extra eslint rules for test files
- chore(format): apply prettier formatting to a11y-touched templates
- chore(test): pin runningOnRaspberryPi=false in flaky status-gateway test
- chore(api): validate port-range bodies with a class-validator DTO
- test(audit): cover audit coverage gaps and close concurrent-PATCH race they exposed
- chore(test): use type cast for private logger spy
- fix(matter): type fabricId and nodeId as strings
- chore(plugins): align npm search result types with the live registry response
- chore: update deprecation script from homebridge repo
- chore(deps): bump the actions group with 2 updates (#2831) (@dependabot)
- test: stop linux platform-tools e2e from shutting down the CI runner
- chore: dependency updates

### Homebridge Dependencies

- `@homebridge/hap-client` @ `v5.0.0`
- `@homebridge/node-pty-prebuilt-multiarch` @ `v0.13.1`
- `@homebridge/plugin-ui-utils` @ `v2.2.4`

## v5.23.0 (2026-05-12)

### UI Changes

- i18n: updates to the `de.json` language file (#2793) (@michi-onl)
- feat: support disabling hap on main and child bridges
- fix: ssl keycert upload requires both files at once
- fix: remove beta badge - terminal theme + log search
- feat: highlight matching accessory in remove-from-cache list
- fix: accessory layout drag-drop reorders wrong tile
- fix: blank terminal on navigate-back after v5.21
- fix: repeated socket emits after navigating between pages
- fix: plugin cards briefly flash "needs setup" icon when navigating

### Other Changes

- chore: bump minimum node version to v22.12.0
- ci: bump version of `viperproject/create-nightly-release` to `v2` (@NorthernMan54)
- chore: dependency updates
- docs: create claude info file
- chore: update `engines.homebridge` for homebridge 2.0
- fix: feature flags ignore homebridge prerelease versions
- fix: write `hideMatterAlert` to local cache on matter toggle
- fix: configured `lang` ignored on refresh
- fix: remove dead `message2` block from information modal
- docs: factual touch-up of `README`

### Homebridge Dependencies

- `@homebridge/hap-client` @ `v4.0.4`
- `@homebridge/node-pty-prebuilt-multiarch` @ `v0.13.1`
- `@homebridge/plugin-ui-utils` @ `v2.2.3`

## v5.22.0 (2026-04-19)

### UI Changes

- fix: matter icon conditions in reset accessories modal
- feat: show release notes for all plugin versions
- fix: attempt to fix terminal cursor not focusing
- refactor: replace `@angular/animations` with css transitions
- feat: restyle port overview modal to match ui

### Other Changes

- fix: plugin config - sync data on array item reorder
- chore: bump `@antfu/eslint-config` from `v7` to `v8`
- chore: bump `typescript` from `v5` to `v6` (backend)
- fix: order of ops. deleting matter child bridge
- fix: restart page stuck when server restarts quickly
- fix: various type fixes in angular `.html` files
- fix: fall back to tarball when `nodesource` is on 32-bit `arm` (@copilot)
- fix: skip plugin dirs missing `package.json` during discovery
- tests: add more backend tests; improve coverage to >50%
- fix: enable `strictTemplates` and fix template type errors
- fix: hide `BridgeNode` matter devices on accessories page
- fix: hide titles when matching items not rendered
- chore: bump `typescript` from `v5` to `v6` (frontend)
- chore: change typescript targets to `esnext`
- fix: string spread corrupting accessory blacklist
- fix: `return` exceptions instead of `throw`
- fix: inverted log colour removal logic
- fix: `networkInterfaces()` not awaited in backup restore
- fix: duplicate viewport event listener in config editor
- fix: missing translation fallback for non-english users
- fix: path traversal in cached accessory deletion
- fix: xss via `innerHTML` in setup wizard
- fix: xss via plugin metadata in custom ui html
- fix: ssl passphrase exposed to frontend api
- fix: `setItem` missing forbidden key validation
- fix: terminal buffer growing unbounded without config
- fix: expired token data set after `logout()`
- fix: unsubscribed observables in multiple components
- fix: xterm not disposed on restore modal close
- tests: add tests covering recent bug fixes
- fix: accessory control list should filter matter
- fix: widget options disable save on no changes
- fix: hide humidity sliders when no auto mode
- fix: hide heating sliders when no auto mode

### Homebridge Dependencies

- `@homebridge/hap-client` @ `v4.0.3`
- `@homebridge/node-pty-prebuilt-multiarch` @ `v0.13.1`
- `@homebridge/plugin-ui-utils` @ `v2.2.3`

## v5.21.0 (2026-03-30)

### Important Notes

- ⚠️ This is a large update with significant changes under the hood. While we have tested, if you are running a mission-critical Homebridge instance, consider waiting a few days after release before updating.
  - You can report any issues you encounter on [GitHub](https://github.com/homebridge/homebridge-config-ui-x/issues), please check first as your issue may have already been reported.
- ⚠️ Homebridge UI now supports the last two versions of Chrome, Edge, Firefox and Safari.
  - This does not necessarily mean that the UI will not work on older browser versions.

### UI Changes

- upgrade `xterm` to `v6` + style improvements
- added option: global terminal/log window settings
- improvements to add/edit/remove accessory ui rooms
- improvements to add/edit/delete user forms and ui
- use new font-awesome `ko-fi` icon for donate modal
- add more entries to the credits modal
- update remove all accessories component
- improvements to matter components
- feat: air quality sensor matter device
- accessory tile + modal improvements/fixes
- improve keyboard loading on terminals
- apply save button to accessory info modal
- bring widget mobile visibility into visibility modal

### Other Changes

- fix: prioritise scoped plugins in plugin search results
- fix: validate `version` parameter type in `triggerUpdate`
- fix: validate backup ID format to prevent path traversal
- fix: validate device ID format to prevent path traversal
- chore: consolidate regex into shared file (backend)
- chore: consolidate regex into shared file (frontend)
- chore: refresh some screenshots in `screenshots` folder
- fix: add `username`/`password` attributes to login form
- angular `v20` to `v21` code migration
- add new component for required field indicator
- improve search term matching on settings page
- lint: apply `angular/template` rules
- prioritise scoped plugins in plugin search results
- `configChanged` events keep `updatePluginConfig`() changes
- fix duplicate restart modals showing + not hiding
- refresh users screenshot in `screenshots` folder
- use state labels for `CurrentMediaState`
- enable `strict` mode in `./ui` tsconfig + code fixes
- fix: plugin config - sync data on array item removal

### Homebridge Dependencies

- `@homebridge/hap-client` @ `v4.0.2`
- `@homebridge/node-pty-prebuilt-multiarch` @ `v0.13.1`
- `@homebridge/plugin-ui-utils` @ `v2.2.3`

## v5.20.0 (2026-03-21)

### UI Changes

- updates to the `th.json` language file (#2742) (@tomzt)

### Other Changes

- plugins: check for default `CHANGELOG` when no releases (#2746) (@dnicolson)
- code improvements for updated lint rules
- dependency updates + fix imports

### Homebridge Dependencies

- `@homebridge/hap-client` @ `v4.0.1`
- `@homebridge/node-pty-prebuilt-multiarch` @ `v0.13.1`
- `@homebridge/plugin-ui-utils` @ `v2.2.2`

## v5.19.0 (2026-03-04)

### UI Changes

- info widget - remove margin on small table (#2727) (@dnicolson)
- create the `vi.json` language file (@khanhnd88)
  - 🗺️ The Homebridge UI is now available in 29 different languages!
- dependency + lint updates

### Homebridge Dependencies

- `@homebridge/hap-client` @ `v3.4.0`
- `@homebridge/node-pty-prebuilt-multiarch` @ `v0.13.1`
- `@homebridge/plugin-ui-utils` @ `v2.2.1`

## v5.18.0 (2026-02-22)

### UI Changes

- updates to the `uk.json` language file (#2724) (@xrust83)
- improve loading spinner on backup restore
- promote scheduled cron feature from beta
- promote advertise via mdns feature from beta
- promote inactivity based session from beta
- run angular migrations `ngclass-to-class` + `style`
- a11y: improvements to custom plugins modal (from #2677) (@rfiorentino1)
- add bridge filter dropdown to accessories page
- a11y: improvements to config restore modal (from #2677) (@rfiorentino1)
- a11y: improvements to terminal component (from #2677) (@rfiorentino1)
- merge accessory combos of fan+heater/humidifier (see #2713)

### Other Changes

- fixed installing plugins from backup restore
- update types for github plugin lists
- list angular eslint rules in config for the future
- updated dependencies

### Homebridge Dependencies

- `@homebridge/hap-client` @ `v3.3.0`
- `@homebridge/node-pty-prebuilt-multiarch` @ `v0.13.1`
- `@homebridge/plugin-ui-utils` @ `v2.2.0`

## v5.17.0 (2026-02-14)

### UI Changes

- improvements for homebridge v2
- add a link to unmaintained plugins in dev support

### Other Changes

- fix deprecation github workflow script
- update to use `v2` release plugin bundles
- replace accessories screenshot in readme
- updated dependencies
- use angular eslint rules in ui folder + fix lint

### Homebridge Dependencies

- `@homebridge/hap-client` @ `v3.3.0`
- `@homebridge/node-pty-prebuilt-multiarch` @ `v0.13.1`
- `@homebridge/plugin-ui-utils` @ `v2.2.0`

## v5.16.0 (2026-02-08)

### ⚠️ Update Info Widget Changes

- If you had previously set an update preference for Homebridge or Homebridge UI, you will need to set this preference again.
  Please open the _Manage Version_ modal (by clicking on _Homebridge_ or _Homebridge UI_ in the _Update Info Widget_) and set your preference again in the _Update Preferences_ section.
- The _Hide Node Info_ widget setting on the _Update Info Widget_ has been removed.
  Please open the _Node Info_ modal (by clicking on _Node.js_) and set a preference in the _Update Preferences_ section for the same functionality.

### UI Changes

- adjust settings session timeout input elements (#2716) (@dnicolson)
- fix settings display of mdns advertise option
- refactor homebridge/ui update settings
- show plugin icons on homebridge v2 update modal
- update min version for homebridge v2

### Other Changes

- dependency updates

### Homebridge Dependencies

- `@homebridge/hap-client` @ `v3.1.3`
- `@homebridge/node-pty-prebuilt-multiarch` @ `v0.13.1`
- `@homebridge/plugin-ui-utils` @ `v2.1.3`

## v5.15.2 (2026-01-31)

### UI Changes

- updates to the `uk.json` language file (#2715) (@xrust83)
- fix docker update modal styles in dark mode

### Other Changes

- dependency updates

### Homebridge Dependencies

- `@homebridge/hap-client` @ `v3.1.2`
- `@homebridge/node-pty-prebuilt-multiarch` @ `v0.13.1`
- `@homebridge/plugin-ui-utils` @ `v2.1.2`

## v5.15.1 (2026-01-23)

### ⚠️ 2FA Updates

If you have two-factor authentication (2FA) enabled and set it up with an older version of the UI,
you may see a notification asking you to upgrade your 2FA secret for improved security.

Your current 2FA should continue to work, but we recommend following the prompt to disable
and re-enable 2FA to upgrade to a more secure secret format. This is a one-time process
and only affects users who initially set up 2FA before the recent security library update.

If you do not use 2FA, or you do not see any prompts, no action is needed.

### UI Changes

- i18n: add missing 'clear' language string (#2700) (@rfiorentino1)
- fix support legacy otp secrets after `otplib` upgrade

### Other Changes

- dependency updates

### Homebridge Dependencies

- `@homebridge/hap-client` @ `v3.1.2`
- `@homebridge/node-pty-prebuilt-multiarch` @ `v0.13.1`
- `@homebridge/plugin-ui-utils` @ `v2.1.2`

## v5.15.0 (2026-01-17)

### UI Changes

- feat: node update preferences + dev docs improvements (#2685) (@seidnerj)
- fix disable plugin showing incorrect `keepOrphans` (#2692) (@copilot)
- feat: add separate beta preferences for plugins (#2687) (@seidnerj)
- further tweaks for node + plugin update preferences
- fix manage plugin show back btn after plugin install
- open accessory info on tile loading icon click
- a11y: improvements to plugin markdown directive (from #2677) (@rfiorentino1)
- first step of improvements to https settings (@donavanbecker)
- a11y: improvements to plugin json schema forms (from #2677) (@rfiorentino1)

### Other Changes

- update `@antfu/eslint-config` lint package to `v7`
- upgrade `otplib` to `v13` + migrate code
- weather widget: put text into strings for i18n

### Homebridge Dependencies

- `@homebridge/hap-client` @ `v3.1.2`
- `@homebridge/node-pty-prebuilt-multiarch` @ `v0.13.1`
- `@homebridge/plugin-ui-utils` @ `v2.1.2`

## v5.14.0 (2026-01-02)

Wishing all our users a very happy and fulfilling 2026! 🎉

### UI Changes

- fix lock accessory info with no linked services
- accessory info + icon for access code service
- use back btn from release notes to manage version
- a11y: button label improvements on manage version

### Other Changes

- remove unused import from security system component
- optimise api calls on opening uninstall component
- dependency updates

### Homebridge Dependencies

- `@homebridge/hap-client` @ `v3.1.2`
- `@homebridge/node-pty-prebuilt-multiarch` @ `v0.13.1`
- `@homebridge/plugin-ui-utils` @ `v2.1.2`

## v5.13.1 (2025-12-27)

### UI Changes

- apply patch to `@ng-formworks/core` to fix condition issue

### Homebridge Dependencies

- `@homebridge/hap-client` @ `v3.1.2`
- `@homebridge/node-pty-prebuilt-multiarch` @ `v0.13.1`
- `@homebridge/plugin-ui-utils` @ `v2.1.2`

## v5.13.0 (2025-12-27)

### UI Changes

- add `NFCAccess` as hidden accessory service
- add status to security system modal
- move reset status layout button into row
- expose unique id on accessory info modal + copy icon (@NorthernMan54)
- add support for plugin ui i18n (from #2597) (@justjam2013)
- add cpu temperature to widget on mac systems
- don't show `pointer: cursor;` on pending accessory tiles
- a11y: improvements to accessory info/tile + add room (from #2677) (@rfiorentino1)

### Other Changes

- fix discord notifications on publish new version
- add node/glib version references in `linux.ts` (@NorthernMan54)
- use `curly': ['error', 'all']` eslint rule
- dependency updates

### Homebridge Dependencies

- `@homebridge/hap-client` @ `v3.1.2`
- `@homebridge/node-pty-prebuilt-multiarch` @ `v0.13.1`
- `@homebridge/plugin-ui-utils` @ `v2.1.2`

## v5.12.0 (2025-12-15)

### UI Changes

- updates to the `it.json` language file (#2664) (@g-flex)
- updates to the `de.json` language file (#2665) (@michi-onl)
- move control list setting to under insecure mode setting
- never hide the search button on the plugins page
- added log search facility on main logs page
- convert main spinner animation from `svg` to `css`
- use transitions when changing between light and dark backgrounds
- add a couple more post-update messages
- show spinner when backing up before updating hb/ui
- restore required field indicators in plugin config forms
- make loading spinners consistent across the ui

### Other Changes

- update npm publish process for `oidc` auth
- update npm publish process for `oidc` auth (fix)
- fix: adjusted timeout for npm requests to 30 seconds (@NorthernMan54) (#2655, #2656)
- recommend update to node 24 when available
- dependency updates

### Homebridge Dependencies

- `@homebridge/hap-client` @ `v3.1.2`
- `@homebridge/node-pty-prebuilt-multiarch` @ `v0.13.1`
- `@homebridge/plugin-ui-utils` @ `v2.1.2`

## v5.11.2 (2025-12-06)

### UI Changes

- updates to the `th.json` language file (#2659) (@tomzt)

### Other Changes

- dependency updates

### Homebridge Dependencies

- `@homebridge/hap-client` @ `v3.1.2`
- `@homebridge/node-pty-prebuilt-multiarch` @ `v0.13.1`
- `@homebridge/plugin-ui-utils` @ `v2.1.2`

## v5.11.1 (2025-11-27)

### Other Changes

- fix required csp for monaco web workers

### Homebridge Dependencies

- `@homebridge/hap-client` @ `v3.1.2`
- `@homebridge/node-pty-prebuilt-multiarch` @ `v0.13.1`
- `@homebridge/plugin-ui-utils` @ `v2.1.2`

## v5.11.0 (2025-11-25)

### UI Changes

- fix: plugins/accessories not displaying
- fix: show all child bridge details, not just first
- fix: fix removing listeners events from sidebar
- update `monaco-editor` to `v0.55.1` + more deps

### Other Changes

- replace badges in readme, use `shields.io`
- run angular migration - use self-closing tags

### Homebridge Dependencies

- `@homebridge/hap-client` @ `v3.1.2`
- `@homebridge/node-pty-prebuilt-multiarch` @ `v0.13.1`
- `@homebridge/plugin-ui-utils` @ `v2.1.2`

## v5.10.0 (2025-11-16)

### UI Changes

- updates to the `uk.json` language file (#2618) (@xrust83)
- updates to the `th.json` language file (#2628) (@tomzt)
- fix german welcome translation typo
- add spinners for loading data widget values
- hide ssl settings when on hb raspbian image
- hide accessory widget if insecure mode disabled
- rename insecure option to accessory control
- improve json schema for ui settings section
- avoid refreshing after changing widget setting
- avoid refresh after plugin install/setting change
- shorten arrow button for same row height
- monospace input font for relevant options
- scheduled restart option for (child) bridges

### Other Changes

- add method to determine if running on raspbian image
- fix node deprecation `DEP0190` (shell option)
- config editor - fix restart case of no child bridges
- code styling chore - consistent code spacing
- extract 'extract' string to language files
- lift from beta - custom types, betas, terminal
- convert repo to esm modules
- enable nestjs logging when in dev mode
- add api endpoint for updating a package

### Homebridge Dependencies

- `@homebridge/hap-client` @ `v3.1.2`
- `@homebridge/node-pty-prebuilt-multiarch` @ `v0.13.1`
- `@homebridge/plugin-ui-utils` @ `v2.1.1`

## v5.9.0 (2025-11-01)

### UI Changes

- updates to the `th.json` language file (#2592) (@tomzt)
- updates to the `zh-cn.json` language file (#2594) (@honue)
- consistent sizing of input fields and select fields
- status qr code widget - show pin in monospace
- bridges widget - show bridges as restarting on full restart
- do not hide search button when no search results found
- close settings restart toast if any restart button clicked
- change session timeout from seconds to days, hours, minutes
- updated various dependencies
- support `dynamicDefaults` in config schema forms
- use homebridge icon for child bridges
- refactor child bridge screen with config alerts
- hide widgets that do not exist in const list

### Other Changes

- implement simple feature flags system dependent on hb version
- fix type import in config editor test file
- improve schemas and types for bridges
- get available port function should adhere to configured range
- update versions of actions, remove `macos-13`

### Homebridge Dependencies

- `@homebridge/hap-client` @ `v3.1.2`
- `@homebridge/node-pty-prebuilt-multiarch` @ `v0.13.1`
- `@homebridge/plugin-ui-utils` @ `v2.1.0`

## v5.8.0 (2025-09-27)

### UI Changes

- remove accessory focus style (#2582) (@dnicolson)
- updates to the `uk.json` language file (#2584) (@xrust83)
- updates to the `th.json` language file (#2590) (@tomzt)
- detect full restart needed after config (editor) update
- fix microphone active state on accessory tile
- fix air purifier off switch in control modal
- fix infinite loading spinner on authentication expiry (@copilot)
- added config option to advertise the ui over mdns
- added config option to for inactivity-based session timeout

### Homebridge Dependencies

- `@homebridge/hap-client` @ `v3.1.2`
- `@homebridge/node-pty-prebuilt-multiarch` @ `v0.13.1`
- `@homebridge/plugin-ui-utils` @ `v2.1.0`

## v5.7.0 (2025-09-20)

### UI Changes

- fix sidebar scrollbars (#2574) (@dnicolson)
- refreshed icons: heater, cooler, de/humidifier + thermostat
- put services types into translatable strings
- prevent url-based settings from being changed from a pwa
- add search bar on settings page for filtering options
- implement html page titles on section pages (#2579)
- fix for custom uis showing schema form

### Other Changes

- remove logging of every `MessageEvent` (#2575) (@dnicolson)
- preserve custom service info for undiscovered accessories
- improvements to backend types and organisation
- add GET endpoint for disabled update notifications API (#2580)

### Homebridge Dependencies

- `@homebridge/hap-client` @ `v3.1.2`
- `@homebridge/node-pty-prebuilt-multiarch` @ `v0.13.1`
- `@homebridge/plugin-ui-utils` @ `v2.1.0`

## v5.6.1 (2025-09-13)

### UI Changes

- updates to the `th.json` language file (#2564) (@tomzt)
- updates to the `ja.json` language file (#2570) (@FreeWiFi7749)
- add node 24 info to node modal + prevent node 24 upgrades on 32-bit systems

### Other Changes

- add pull request targeting guidelines to copilot instructions (#2563) (@NorthernMan54)
- include `homebridge` check with prefer betas settings
- hide updates for the ui when running in dev mode
- temporary fix for `@ng-formworks/core` for schemas

### Homebridge Dependencies

- `@homebridge/hap-client` @ `v3.1.2`
- `@homebridge/node-pty-prebuilt-multiarch` @ `v0.13.1`
- `@homebridge/plugin-ui-utils` @ `v2.1.0`

## v5.6.0 (2025-09-06)

### UI Changes

- refreshed icons: lightbulb, switch, outlet + unknown
- update `monaco-editor` from `v0.21.3` to `v0.52.2`
- allow user to choose config comparison view type
  - the default view is the **new inline view**, which shows the differences together
  - a new button allows switching between the inline view and the **existing side-by-side view**
- improvements to frontend route auth, guards and auth services
- improvements to schema and translations in config editor
- add schema info and validation to manual plugin config editor
- show plugin schema header and footer in plugin json editor
- hide search button when no plugins installed
- show help on accessories when no plugins installed
- add config option to always show beta versions of plugins
- fix ios safari burger menu viewport issue
- update to use font-awesome v7
- fix: no `TouchEvent` in safari to fix toggles
- fix floating-point precision issues in temperature display

### Other Changes

- minor performance updates
- added copilot instructions file (#2544) (copilot)

### Homebridge Dependencies

- `@homebridge/hap-client` @ `v3.1.1`
- `@homebridge/node-pty-prebuilt-multiarch` @ `v0.13.1`
- `@homebridge/plugin-ui-utils` @ `v2.1.0`

## v5.5.0 (2025-08-28)

### UI Changes

- updates to the `th.json` language file (#2528) (@tomzt)
- updates to the `uk.json` language file (#2532) (@xrust83)
- refreshed icons: security system
- refreshed icons: lock mechanism
- refreshed icons: irrigation system + valves
- refreshed icons: light, leak, motion, occ., hum. sensor
- expand/collapse state saving for update information - docker information (#2529) (@NorthernMan54)
- updates to the credits modal
- recommend child bridges for accessory-based plugins
- fix for accessory control issue on android-edge/chrome
- page loading spinner should not block access to menus
- fix link to swagger docs in development mode
- fix host and reverse proxy host settings not showing current value
- fix instructions on login page for recovering admin account
- show system info table rows when data is ready per row
- allow show/hide widgets and widget config on mobile

### Other Changes

- ignore some host settings in dev mode for compatibility
- refactor function to detect changes to json config on save

### Homebridge Dependencies

- `@homebridge/hap-client` @ `v3.1.1`
- `@homebridge/node-pty-prebuilt-multiarch` @ `v0.13.1`
- `@homebridge/plugin-ui-utils` @ `v2.1.0`

## v5.4.1 (2025-08-05)

### UI Changes

- updates to the `pl.json` language file (#2522, #2523) (@mkz212)
- reduce font size in accessory label by 1px
- updates to the credits modal
- make red restart child bridge button on plugin log modal
- refreshed icons: stateless programmable switch

### Other Changes

- fix custom uis which use ui translation strings

### Homebridge Dependencies

- `@homebridge/hap-client` @ `v3.1.1`
- `@homebridge/node-pty-prebuilt-multiarch` @ `v0.13.1`
- `@homebridge/plugin-ui-utils` @ `v2.1.0`

## v5.4.0 (2025-08-02)

### UI Changes

- updates to the `th.json` language file (#2520) (@tomzt)
- json config editor to offer child bridge restarts where possible
- improvements to the restore config file modal
- terminal session persistence and macos shell optimization (#2493) (@seidnerj)
  - big thank you to @seidnerj for this contribution!
  - to read more info about these changes, see the [pull request](https://github.com/homebridge/homebridge-config-ui-x/pull/2493#issue-3226899065)
- small tweaks to persistent terminal integration
- show/copy user qr code secrets when setting up 2fa
- fix json schema icons from font awesome update
- disable plugin notes now based on keep orphans setting
- text clarification in users support modal
- remove glibc checks as node 18 is now unsupported
- add restart child bridges option to plugin log modal
- node version modal: show hb/ui/plugin compatibility
- air purifier tile: update icon to match new style
- robot vacuum tile: use css to use a single svg file
- custom types: expose a switch/outlet as a garage door and vice versa
- garage door tile: show when obstruction detected
- air quality sensor tile: update icon to match new style
- show in sys info widget if arch is 32-bit or 64-bit
- fix for custom ui colouring in dark mode
- updated icons: co, co2, smoke, contact, garage
- thermostat accessory: show target slider when available
- updated icon for door, window and window covering services
- accessory info: show props on characteristic click
- credits modal: added new section for translations
- custom types: expose a switch/outlet as a washing machine
- refreshed icons for fan, television, speaker + filter
- added confirmation modal for shutting down

### Other Changes

- added `arm` runners to the ui workflows for testing
- make 'keep orphans' setting available in ui settings service
- improve types for widgets
- upgrade `@ngx-translate/core` from `v16` to `v17`
- fix get pairings, ignore `.json.bak` files

### Homebridge Dependencies

- `@homebridge/hap-client` @ `v3.1.1`
- `@homebridge/node-pty-prebuilt-multiarch` @ `v0.13.1`
- `@homebridge/plugin-ui-utils` @ `v2.1.0`

## v5.3.0 (2025-07-23)

### UI Changes

- update 'on' colour for sliding checkbox in dark grey theme
- custom types: expose a switch/outlet as a lock and vice versa
- update `monaco-editor` from `0.18.1` to `0.21.3`
- fix new users created are always created as admins
- disable edit user form if no changes are made
- hide terminal widget for non-admin users
- hide bridge restart buttons in widget for non-admin users
- hide unauthorised controls on accessories page for non-admin users
- re-enable logs for non-admin users, but hide unauthorised controls
- hide power options page for non-admin users
- allow non-admin users read-only access to the plugins page
- validate login redirect route for non-admin users
- hide unauthorised controls on status page for non-admin users
- add text on show/hide widget modal to explain layout is shared across all users
- grammar: replace 'unchargeable' with 'not chargeable' on battery tile
- show admin/non-admin icon on user cards for easier identification
- added support icon and modal on users page
- use a new component for support modal footers for suggestions

### Other Changes

- set the minimum wanted version of node to `v20.19.0`
- fix undefined `error.error` instances in various places
- revert to using angular http `withInterceptorsFromDi`
- fix type of ngbtooltip `openDelay` in angular templates
- updated dependencies

### Homebridge Dependencies

- `@homebridge/hap-client` @ `v3.1.1`
- `@homebridge/node-pty-prebuilt-multiarch` @ `v0.13.1`
- `@homebridge/plugin-ui-utils` @ `v2.1.0`

## v5.2.0 (2025-07-17)

### Node.js Version

- ️⚠️ The `hb-service` backend now has a stricter Node.js version requirement:
  - if you are running Node.js `v20`, then you must be running at least `v20.19.0`
  - if you are running Node.js `v22`, then you must be running at least `v22.12.0`
  - if you are running Node.js `v24`, then you must be running at least `v24.0.0`
    - although remember that `v24` is not officially supported yet
- The UI will not allow you to update to UI `v5.2.0` if you are running an unsupported version of Node.js
- Check the [Homebridge Wiki](https://github.com/homebridge/homebridge/wiki/How-To-Update-Node.js) for instructions on how to update Node.js on your system

### Other Changes

- update node engines to `^20.19.0 || ^22.12.0 || ^24.0.0`

### Homebridge Dependencies

- `@homebridge/hap-client` @ `v3.0.0`
- `@homebridge/node-pty-prebuilt-multiarch` @ `v0.13.1`
- `@homebridge/plugin-ui-utils` @ `v2.1.0`

## v5.1.0 (2025-07-17)

### UI Changes

- only show hbv2 readiness icon when ready to show
- migrate to use `fetch()` for http requests
- Fix alignment of Plugin Updates in Horizontal Mode (#2495) (@NorthernMan54)
- offer to download a backup before updating homebridge/ui
- updates to the `he.json` language file (@seidnerj)
- pass through plugin display name to logs after update
- fix accidental hiding of startup settings section

### Homebridge Dependencies

- `@homebridge/hap-client` @ `v3.0.0`
- `@homebridge/node-pty-prebuilt-multiarch` @ `v0.13.1`
- `@homebridge/plugin-ui-utils` @ `v2.1.0`

## v5.0.0 (2025-07-13)

### ⚠️ Breaking Changes

- This version of the Homebridge UI:
  - Is compatible with Homebridge `v1` and `v2-beta`, with no plans to drop support for Homebridge `v1` in the near future.
  - Drops support for Node.js `v18` and earlier, so please update to `v20` or `v22` - [more info on updating](https://github.com/homebridge/homebridge/wiki/How-To-Update-Node.js)
  - Drops support for Raspberry Pi devices running on the `armv6` architecture (like the Pi 1 and Pi Zero) - please update your hardware
  - Drops support for instances using `pnpm` as the package manager - consider updating your Homebridge instance to use npm instead - [more info on updating](https://github.com/homebridge/homebridge-apt-pkg/blob/latest/README.md#using-apt)

### UI Changes

- updates to the `fi.json` language file (#2253) (@l1500s)
- update default dashboard layout
- add support for dark mode switching with custom plugin uis (@NorthernMan54)
- Display Docker Version Details in the Update Information Box (#2488) (@NorthernMan54)
- allow to reinstall installed versions of plugins

### Other Changes

- improvements to the deprecate versions workflow
- retire use of `pnpm` and code references
- bump the default node version from 20 to 22
- make terminal enabled by default on new macOS hb-service installs
- set service mode as default, remove standalone
- Initial support for NodeJS 24 in preparation for LTS in Fall of 2025 (#2451) (@NorthernMan54)
- update `fastify` and `nestjs` dependencies

### Homebridge Dependencies

- `@homebridge/hap-client` @ `v3.0.0`
- `@homebridge/node-pty-prebuilt-multiarch` @ `v0.13.1`
- `@homebridge/plugin-ui-utils` @ `v2.1.0`

## v4.80.0 (2025-07-12)

- This version of Homebridge UI is likely to be the **last minor version** on the `v4.x` branch.
- The `4.x` branch will continue to receive security updates and bug fixes for the foreseeable future.

### Other Changes

- update github url for plugin bundle downloads
- allow displaying some accessories with a robot vacuum icon in the ui
- do not return deprecated versions of npm packages across the ui
- add workflow for deprecating old versions of Homebridge UI

### Homebridge Dependencies

- `@homebridge/hap-client` @ `v3.1.0`
- `@homebridge/node-pty-prebuilt-multiarch` @ `v0.11.14`
- `@homebridge/plugin-ui-utils` @ `v2.1.0`

## v4.79.0 (2025-07-09)

### UI Changes

- updates to the `th.json` language file (#2482) (@tomzt)
- updates to the `th.json` language file (#2483) (@tomzt)
- updates to the `nl.json` language file (#2487) (@hendriksen-mark)
- various updates to the backup/restore modal
- fix list of selected network adapters in modal
- battery - style as green when charging
- thermostat - open control modal on long click
- show release notes when npm and gh release match
- add control modal for filter to reset filter life
- show bool characteristic descriptions in info modals
- show colour temp values in mired and kelvin
- add saturation control to lightbulb control modal
- add transparency to slider handles in accessory control modals
- obtain hb/ui changelog from the most recent github tag
- add plugin support button and modal
- add plugin search button, hide bar by default
- add tab in plugins showing plugin analytics in `iframe`
- allow applying a custom service to an accessory's service
  - change between `Switch`, `Outlet`, `Lightbulb`, `Fan`, `Television`, `Valve`, `AirPurifier`, `Heater`, `Cooler`, `Humidifier`, `Dehumidifier` for these accessory types
  - change between `Door`, `Window`, `WindowCovering` for these accessory types
  - change between `Doorbell`, `Microphone`, `Speaker`, `SmartSpeaker` for these accessory types
  - this can be set in the accessory info modal, more options to come in the future
- custom service changing - add more to group one
- add option to show `npm` version with node version
  - this can be enabled in the update info widget settings by clicking the spanner icon in the top right corner of the widget on hover (from a desktop, when in unlocked mode)
- add control modal for smart speaker accessories
- prevent accessory control modal open when loading
- add control modal for doorbell accessories
- add control modal for microphone accessories
- allow custom type changing - doorbell, microphone, speaker

### Other Changes

- code cleanup inside angular module files
- refactor ui types into interface files
- rename hap icon files for consistency
- rename accessory type component files for consistency
- angular-wide code refactoring and cleanup

### Homebridge Dependencies

- `@homebridge/hap-client` @ `v3.1.0`
- `@homebridge/node-pty-prebuilt-multiarch` @ `v0.11.14`
- `@homebridge/plugin-ui-utils` @ `v2.1.0`

## v4.78.1 (2025-07-03)

### Other Changes

- when updating plugin, obtain latest changelog from github

### Homebridge Dependencies

- `@homebridge/hap-client` @ `v3.1.0`
- `@homebridge/node-pty-prebuilt-multiarch` @ `v0.11.14`
- `@homebridge/plugin-ui-utils` @ `v2.1.0`

## v4.78.0 (2025-07-03)

### UI Changes

- fix accessory control modals closing on clicking outside the modal
- small tweaks to various accessory status tiles
- revert display of triggered state in security control modal
- show spinner on settings page until all settings are loaded
- show both version notes and full changelog beforehand on plugin update

### Other Changes

- remove bridge id from control blacklist when removing a bridge
- fix regex for blacklist in config schema file
- bring runner list for actions up-to-date with github availability

### Homebridge Dependencies

- `@homebridge/hap-client` @ `v3.1.0`
- `@homebridge/node-pty-prebuilt-multiarch` @ `v0.11.14`
- `@homebridge/plugin-ui-utils` @ `v2.1.0`

## v4.77.0 (2025-06-29)

### ⚠️ Default Theme Change:

- The default theme for Homebridge UI has been changed from `orange` to `deep-purple`.
  - If you want to change the theme back to `orange`, you can do so in the settings page.

### UI Changes

- updates to the `th.json` language file (#2472) (@tomzt)
- auto restart after version change of hb or ui
- redesigned setup wizard page
- style HBv2/UIv5 icons on status page based on readiness
- security system modal only show valid modes
- refactor settings page with immediate saving
- add support for `uiSchema` within plugin configurations
- add option to hide update notifications for specific plugins
- improve plugin search and result ordering (@justjam2013)
- add icon and tile for filter maintenance accessory

### Other Changes

- Removed redundant Google Smart Home components (@NorthernMan54)

### Homebridge Dependencies

- `@homebridge/hap-client` @ `v3.1.0`
- `@homebridge/node-pty-prebuilt-multiarch` @ `v0.11.14`
- `@homebridge/plugin-ui-utils` @ `v2.1.0`

## v4.76.0 (2025-06-07)

### ⚠️ Config Property Change:

- The `loginWallpaper` UI config property has been renamed to `wallpaper`
- This was detected after the release of v4.76.0, and is being documented here post-release.

### UI Changes

- updates to the `th.json` language file (#2443) (@tomzt)
- improvements to various accessory tiles and modals
- fix occasional issue in backup/restore, revert recent change
- improvements to plugin config validation
  - use `ajv-keywords` to allow validation of unique properties in arrays
- fix form field error state font colour (make it red)
- redesigned login page
- improve wallpaper selection with new modal to upload a file
- refactor HBv2 and UIv5 readiness modals
- move backup settings from ui advanced settings to backup/restore modal
- show lock management service info on lock mechanism info modal
- show characteristic descriptions in info modal when available

### Other Changes

- upgrade to angular `v20`
- bump `plugin-ui-utils` for new theme method

### Homebridge Dependencies

- `@homebridge/hap-client` @ `v2.2.0`
- `@homebridge/node-pty-prebuilt-multiarch` @ `v0.11.14`
- `@homebridge/plugin-ui-utils` @ `v2.1.0`

## v4.75.0 (2025-05-25)

### UI Changes

- updates to the uk.json language file (#2436) (@xrust83)
- updates to the th.json language file (#2437) (@tomzt)
- updates to the `manual_update_command` language string
- show restart modal after installing an already configured plugin
- add long click modal for lock mechanism + management
- improvements to heater/humidifier/thermostat icon+modal
- improvements to battery icon

### Homebridge Dependencies

- `@homebridge/hap-client` @ `v2.1.0`
- `@homebridge/node-pty-prebuilt-multiarch` @ `v0.11.14`
- `@homebridge/plugin-ui-utils` @ `v2.0.2`

## v4.74.0 (2025-05-18)

### UI Changes

- improve plugin manage version ui (#2424) (@apexskier)
- capitalise time zone in system info widget
- add architecture to system info widget
- add checks on system for updating to ui v5
- added screen for ui v5 readiness check
- add color temperature to lightbulb screen (@justjam2013)
- add temperature units to heatercooler (@justjam2013)
- add valve control modal (@justjam2013)
- update speaker tile + control modal (@justjam2013)

### Homebridge Dependencies

- `@homebridge/hap-client` @ `v2.1.0`
- `@homebridge/node-pty-prebuilt-multiarch` @ `v0.11.14`
- `@homebridge/plugin-ui-utils` @ `v2.0.2`

## v4.73.0 (2025-04-19)

### UI Changes

- updates to the `en.json` language file (#2389) (@HenryGelderbloem)
- updates to the `de.json` language file (#2403) (@Staubgeborener)
- updates to the `de.json` language file (#2404) (@Staubgeborener)
- improve icons in bridges widget
- fix individual accessory deselect on remove modal
- improve accessory icons for CO and CO2 sensors
- make secondary blue colour in light mode more distinct

### Other Changes

- fix do not include `--omit=dev` flag in `pnpm` commands
- add lint job for checking all pull requests
- allow package mode users to disable the terminal
- various copilot improvements for file paths
- updated dependencies
- remove `ubuntu-20.04` from actions as unsupported

### Homebridge Dependencies

- `@homebridge/hap-client` @ `v2.1.0`
- `@homebridge/node-pty-prebuilt-multiarch` @ `v0.11.14`
- `@homebridge/plugin-ui-utils` @ `v2.0.2`

## v4.72.0 (2025-03-22)

### UI Changes

- updates to the `th.json` language file (#2365) (@tomzt)
- updates to the `es.json` language file (#2376) (@kyrokode)
- updates to the `id.json` language file (#2377) (@dwaan)
- updates to the `ru.json` language file (#2384) (@SeregaTarasov)
- fixed issue with UI config incorrectly reporting as invalid
- don't allow adding multiple config blocks for singular plugins

### Other Changes

- updated dependencies

### Homebridge Dependencies

- `@homebridge/hap-client` @ `v2.0.6`
- `@homebridge/node-pty-prebuilt-multiarch` @ `v0.11.14`
- `@homebridge/plugin-ui-utils` @ `v2.0.1`

## v4.71.2 (2025-02-23)

### Other Changes

- fix alpha/beta update checks for bundled ui (#2363) (@dnicolson)
- fix ui config validation when default theme selected

### Homebridge Dependencies

- `@homebridge/hap-client` @ `v2.0.5`
- `@homebridge/node-pty-prebuilt-multiarch` @ `v0.11.14`
- `@homebridge/plugin-ui-utils` @ `v2.0.1`

## v4.71.1 (2025-02-22)

### UI Changes

- updates to the `uk.json` language file (#2352) (@xrust83)
- add missing add section button to plugin config screens
- improve active/stale bridge detection
- fix error state on plugin search input

### Other Changes

- re-add `reflect-metadata` to `dependencies` in `package.json`

### Homebridge Dependencies

- `@homebridge/hap-client` @ `v2.0.5`
- `@homebridge/node-pty-prebuilt-multiarch` @ `v0.11.14`
- `@homebridge/plugin-ui-utils` @ `v2.0.1`

## v4.71.0 (2025-02-09)

### UI Changes

- updates to the `uk.json` language file (#2348) (@xrust83)
- allow docker users to disable the UI terminal via env
  - set `HOMEBRIDGE_CONFIG_UI_TERMINAL_ENABLED=0`
  - note that this has not been extensively tested
- fix opening control accessory modal on mobile devices

### Other Changes

- update `@ng-formworks/` dependencies

### Homebridge Dependencies

- `@homebridge/hap-client` @ `v2.0.5`
- `@homebridge/node-pty-prebuilt-multiarch` @ `v0.11.14`
- `@homebridge/plugin-ui-utils` @ `v2.0.1`

## v4.70.0 (2025-02-08)

### UI Changes

- updates to the `th.json` language file (#2338) (@tomzt)
- improvements to long-click accessory control
  - also fixes accessory and room rearranging on the accessories page
  - accessory and status page layout will now be locked by default on each visit
- add message for docker/synology users in node update info modal

### Other Changes

- append `--omit=dev` to `npm i` commands
- clean up `npm` cache before any install/uninstall

### Homebridge Dependencies

- `@homebridge/hap-client` @ `v2.0.5`
- `@homebridge/node-pty-prebuilt-multiarch` @ `v0.11.14`
- `@homebridge/plugin-ui-utils` @ `v2.0.1`

## v4.69.0 (2025-01-25)

### ⚠️ Plugin Config Validation

This version of Homebridge UI adds validation to plugin config screens. This does not apply to manual plugin configuration (with raw `JSON`).

- If your entered configuration is valid, then you will see a green tick by the save button.
- If your configuration is not valid, then you will see an orange warning triangle by the save button. You will still be allowed to save the configuration.
- A plugin can enforce strict validation:
  - For plugin developers: if you want to enforce a valid configuration, you can add `"strictValidation": true` as a root property to your `config.schema.json` file.
  - For users: if the plugin developer has enabled this setting and your configuration is invalid, then you will see a red warning triangle by the save button. You will not be allowed to save the configuration until it is valid.

If you have a plugin which can be configured multiple times, then an icon will be shown on each configuration block.

Plugin developers:

- Please do not rely on this validation and assume that a user's configuration will be valid: you should still validate the user's config on plugin startup
- Remember that some users do not use the UI at all, and other users may prefer to configure using raw `JSON` rather than config screens
- For custom UI screens, the validation icon will be hidden when the save button is disabled (using `homebridge.disableSaveButton()` from `@homebridge/plugin-ui-utils`)
- Please report any cases where the validation is not working as expected

### UI Changes

- updates to the `uk.json` language file (#2312) (@xrust83)
- updates to the `cs.json` language file (#2332) (@DavidHuljak)
- fix typos in hb/ui settings schemas (#2317) (@dnicolson)
- fix margins in update plugin modal
- add plugin config validation functionality
- refactor status and child bridge widgets
  - the existing 'status' widget has been renamed to 'update info' widget
  - the existing 'child bridges' widget has been renamed to 'bridges' widget
  - the homebridge status (from the old status widget) is now shown as a bridge in the new bridges widget
  - node update information has been added to the new update info widget
    - a widget option has been added to hide node update information: this may be useful for docker/synology users
  - homebridge and ui version information has been moved from the footer to the new update info widget
- add 'homebridge name' setting to settings page
- migrate bootstrap from `v4` to `v5`
- fix plugin config/bridge screens for certain plugins
- add lighting mode option for terminal and log widgets
  - only available when the UI is already in light mode
- fix long press on mobile devices
- control fan rotation direction from the ui

### Other Changes

- improvements to GH actions and build processes (@NorthernMan54)

### Homebridge Dependencies

- `@homebridge/hap-client` @ `v2.0.5`
- `@homebridge/node-pty-prebuilt-multiarch` @ `v0.11.14`
- `@homebridge/plugin-ui-utils` @ `v2.0.1`

## v4.68.0 (2025-01-08)

Happy 2025 to all our users! 🎉

### UI Changes

- updates to the `cs.json` language file (#2311) (@DavidHuljak)
- improved messaging on plugin child bridge modal
- further improvements to plugin search
- implement and allow switching to scoped plugins
- merge plugin info and verified modals
  - condensing plugin card into title + three lines of description
- consistent formatting of child bridge names across the ui
- general improvements across the ui
  - status page:
    - individual widget setting form design made consistent with other forms
    - added pairing status to qr code widget
  - plugins page:
    - visual improvements to plugin child bridge settings modal
    - allow plugins to disable/enable the save button in custom uis (see below section)
    - allow configuring [multiple accessories on the same child bridge](https://github.com/homebridge/homebridge/wiki/Child-Bridges#multiple-accessories-on-the-same-child-bridge) via the ui
  - accessories page:
    - changed accessory spanner icon to info icon (more descriptive)
    - accessory info modal redesigned and provides more info where possible like the accessory UUID (including a link to remove from the cache)
    - added support modal with some info about rooms and accessories (visible on desktop)
  - json config page:
    - redesigned restore modal to be more consistent with other modals
  - settings page:
    - chevron icons replaced with arrow-right icons
    - removed restore modal from settings page and is accessible from the backup modal
    - backup modal redesigned to be more consistent with other modals
    - added new display -> menu mode setting which allows keeping the side menu from expanding out on desktop
    - redesigned and improved accessories and bridges sections and modals
  - users page:
    - add user and edit user modals redesigned to be more consistent with other modals
    - user card updated with icon buttons for edit/delete rather than text buttons

### Plugin Custom UI Changes

The UI has recently been updated with `@homebridge/plugin-ui-utils` @ `v2.0.0`, which includes a new feature to allow plugin developers to dynamically enable and disable the `Save` button in the custom UI modal.
Two new methods have been added for this purpose:

- `homebridge.disableSaveButton()`
- `homebridge.enableSaveButton()`

Developers: to maintain compatibility with older versions of the Homebridge UI, it is recommended to check if the methods exist before calling them in your custom UIs:

- `homebridge.disableSaveButton?.()`
- `homebridge.enableSaveButton?.()`

### Other Changes

- auto-fix ui theme setting property if existing value is not valid
- do not allow `armv6l` users to update to UI `v5`

### Homebridge Dependencies

- `@homebridge/hap-client` @ `v2.0.5`
- `@homebridge/node-pty-prebuilt-multiarch` @ `v0.11.14`
- `@homebridge/plugin-ui-utils` @ `v2.0.0`

## v4.67.0 (2024-12-28)

### UI Changes

- add explanation of deleting child bridges when un-toggling
- add filtering to search to improve results (#2286) (@justjam2013) (fixes [#2266](https://github.com/homebridge/homebridge-config-ui-x/issues/2266))
- fix spacing issue with hidden accessories
- make margins consistent of un/lock buttons on status screen
- fix ui not restarting properly after updating the ui
- use broom icon in remove bridge accessories (to match similar modal from plugin menu)

### Other Changes

- improve and finish up previous angular migration
- update `hap-client` + `plugin-ui-utils` hb dependencies
- update dependencies
- improve lint sorting of imports

### Homebridge Dependencies

- `@homebridge/hap-client` @ `v2.0.5`
- `@homebridge/node-pty-prebuilt-multiarch` @ `v0.11.14`
- `@homebridge/plugin-ui-utils` @ `v2.0.0`

## v4.66.0 (2024-12-25)

### UI Changes

- fix verified plugins link in support module (fixes [#2295](https://github.com/homebridge/homebridge-config-ui-x/issues/2295))
- add missing modal footer `<div>`s to accessory control modals
- fix radio button groups in certain accessory control modals (fixes [#2294](https://github.com/homebridge/homebridge-config-ui-x/issues/2294))

### Other Changes

- format svg files nicely as part of lint
- upgrade angular from `v18` to `v19`
- delete unpaired bridges when toggling bridges off (#2284) (@justjam2013) (fixes [#2257](https://github.com/homebridge/homebridge-config-ui-x/issues/2257))

### Homebridge Dependencies

- `@homebridge/hap-client` @ `v1.10.2`
- `@homebridge/node-pty-prebuilt-multiarch` @ `v0.11.14`
- `@homebridge/plugin-ui-utils` @ `v1.0.3`

## v4.65.2 (2024-12-15)

### UI Changes

- Rollback recent changes to plugin search (#2289) (@justjam2013)

### Homebridge Dependencies

- `@homebridge/hap-client` @ `v1.10.2`
- `@homebridge/node-pty-prebuilt-multiarch` @ `v0.11.14`
- `@homebridge/plugin-ui-utils` @ `v1.0.3`

## v4.65.1 (2024-12-13)

### UI Changes

- updates to the `th.json` language file (#2271) (@tomzt)
- updates to the `de.json` language file (#2250) (@Staubgeborener)
- Remove unrelated plugins from search (#2272) (@justjam2013)

### Other Changes

- fix types + update dependencies
- fix attach artifacts to release workflow

### Homebridge Dependencies

- `@homebridge/hap-client` @ `v1.10.2`
- `@homebridge/node-pty-prebuilt-multiarch` @ `v0.11.14`
- `@homebridge/plugin-ui-utils` @ `v1.0.3`

## v4.65.0 (2024-12-08)

### UI Changes

- updates to the `uk.json` language file (#2262) (@xrust83)
- logo and `homebridge` text should link to status page
- Add icons for shower head and water faucet valve types (#2267) (@justjam2013)
- Removed conditional for displaying search exit component (#2269) (@justjam2013)

### Other Changes

- Fix typo in console message (#2264) (@markholland)
- updated dependencies

### Homebridge Dependencies

- `@homebridge/hap-client` @ `v1.10.2`
- `@homebridge/node-pty-prebuilt-multiarch` @ `v0.11.14`
- `@homebridge/plugin-ui-utils` @ `v1.0.3`

## v4.64.0 (2024-11-30)

### UI Changes

- updates to the `de.json` language file (#2249) (@Staubgeborener)
- updates to the `ko.json` language file (#2251) (@alphaorderly)
- updates to the `uk.json` language file (#2255) (@xrust83)
- add reload menu item when using as a PWA

### Other Changes

- dependency updates
- fix npm search max character limit

### Homebridge Dependencies

- `@homebridge/hap-client` @ `v1.10.2`
- `@homebridge/node-pty-prebuilt-multiarch` @ `v0.11.14`
- `@homebridge/plugin-ui-utils` @ `v1.0.3`

## v4.63.0 (2024-11-17)

### UI Changes

- updates to the `th.json` language file (#2211) (@tomzt)
- updates to the `nl.json` language file (#2213) (@tooh)
- updates to the `es.json` language file (#2235) (@AxelDreemurr)
- updates to the `fi.json` language file (#2218, #2229) (@l1500s)
- fix widget config saving on dashboard
- use native language for validation messages where available
  - currently available for `de` `en` `es` `fr` `it` `pt` `zh`
- switch from a top menu to a sidebar menu
- show pairing status for bridges around the ui
- consistent labels for sensor-type accessories
- update default dashboard layout
- remove pnpm warning modal
- use smoke detector icon for carbon monoxide and dioxide sensors

### Other Changes

- migrate `@zajsf/*` to `@ng-formworks/*` for plugin schema forms
- check for service mode when querying child bridge status
- perform a full restart when updating `homebridge`

### Homebridge Dependencies

- `@homebridge/hap-client` @ `v1.10.2`
- `@homebridge/node-pty-prebuilt-multiarch` @ `v0.11.14`
- `@homebridge/plugin-ui-utils` @ `v1.0.3`

## v4.62.0 (2024-10-19)

### UI Changes

- Create fi.json (#2205) (@l1500s)
  - The Homebridge UI is now available in 28 different languages!
- updates to `fi.json` language file (#2206) (@l1500s)
- updates to `ru.json` language file (#2207) (@SeregaTarasov)
- add plugin list modal for updating to hb v2.0
- change placement of page header tooltips to bottom
- single modal for showing/hiding widgets
- option to delete a scheduled backup file
- option to restore a scheduled backup file
  - without the need to download and upload it
- backup modal - move generate now button to list
- add finnish to available languages and settings

### Other Changes

- relocate `disable-plugin` component to `core/plugins` module

### Homebridge Dependencies

- `@homebridge/hap-client` @ `v1.10.2`
- `@homebridge/node-pty-prebuilt-multiarch` @ `v0.11.14`
- `@homebridge/plugin-ui-utils` @ `v1.0.3`

## v4.61.0 (2024-10-11)

### UI Changes

- fix login wallpaper setting field should in safari
  - it should not be offering to populate with a username/password from credentials manager
- move docker startup script to settings
  - this was in the power options module, and is now at the bottom of the 'startup & environment' section in the settings module
- consistent designs for power options modules
  - in particular, the `restart`, `docker-restart`, `linux-restart` and `linux-shutdown` modules
- fix checkboxes widget in plugin config screens (fixes [#2200](https://github.com/homebridge/homebridge-config-ui-x/issues/2200))
- fix json block switching in manual plugin config

### Other Changes

- update angular build tool to `application`

### Homebridge Dependencies

- `@homebridge/hap-client` @ `v1.10.2`
- `@homebridge/node-pty-prebuilt-multiarch` @ `v0.11.14`
- `@homebridge/plugin-ui-utils` @ `v1.0.3`

## v4.60.1 (2024-10-06)

### UI Changes

- fix gsh plugin custom ui
- network widget - explain why ni list is empty

### Other Changes

- update some repo screenshots

### Homebridge Dependencies

- `@homebridge/hap-client` @ `v1.10.2`
- `@homebridge/node-pty-prebuilt-multiarch` @ `v0.11.14`
- `@homebridge/plugin-ui-utils` @ `v1.0.3`

## v4.60.0 (2024-10-05)

- ⚠️ After updating to this release, you may find that your UI theme resets to the default. This reset will only occur once. You can visit the settings section to change it back to your preferred theme.
- ⚠️ If you use the `/api/auth/settings` endpoint (e.g. in a custom application), please note that this endpoint now returns less information for an unauthenticated user.
  It will return a full payload when a valid access token is provided.

### UI Changes

- added more notification messages to translation files
- settings option to clear accessory cache for a specific bridge
  - only available when running in service mode
- enable child bridge by default when installing a plugin
- change icon of plugin manage version feature
- add a reset accessories feature to the plugin card
  - only available when running a plugin in a child bridge and in service mode
- add warning for older homebridge apt package users still running `pnpm`
- split light/dark mode from themes, auto-change with browser changes
- move login wallpaper from advanced settings to main settings
- updates to `pl` language file (#2194, #2197) (@mkz212)
- use new child bridge restart modal for after plugin config changes
- open plugin config screen automatically after install plugin
- open plugin logs screen automatically after update plugin
  - this will only pop up when the plugin is running in a child bridge, and Homebridge does not need to be restarted
  - if this turns out to be an unpopular addition then it can be reverted in a future release!
- ui small tweaks to when buttons are loading/disabled
- another attempt to fix tooltips appearing in front of modals
- re-add 'lost' deep purple theme colour

## Other Changes

- upgrade `angular` from `v15` to `v16`
- upgrade `angular` from `v16` to `v17`
- upgrade `angular` from `v17` to `v18`
- upgrade and re-patch `@zajsf/` dependencies
- upgrade some ui dependencies
  - upgraded `ng2-charts` and `ngx-md` to most recent major versions
  - move from `ngx-monaco-editor` to `ngx-monaco-editor-v2`
- add `css` linting to ui, fixed existing issues
- add `html` linting to ui, fixed existing issues
- upgrade `@ng-bootstrap/ng-bootstrap` and fix accordions

### Homebridge Dependencies

- `@homebridge/hap-client` @ `v1.10.2`
- `@homebridge/node-pty-prebuilt-multiarch` @ `v0.11.14`
- `@homebridge/plugin-ui-utils` @ `v1.0.3`

## v4.59.1 (2024-09-30)

### UI Changes

- fix some log settings are not visible in service mode (#2196) (@NorthernMan54)
- fix restart not appearing on first plugin save
- fix tooltips appearing over modals

### Homebridge Dependencies

- `@homebridge/hap-client` @ `v1.10.2`
- `@homebridge/node-pty-prebuilt-multiarch` @ `v0.11.14`
- `@homebridge/plugin-ui-utils` @ `v1.0.3`

## v4.59.0 (2024-09-27)

### UI Changes

- The following change only applies when running Homebridge 2.0-beta
  - allow a `Debug Mode` setting per child bridge:
    - this can be configured in the child bridge modal
    - the general `Homebridge Debug Mode` now only applies to the main Homebridge bridge
- increase width of notifications to `100%` on mobile devices
- fix some styles on smaller screeners
- hide settings section description on collapse
- improve visibility of restart button in settings
- allow translation for incorrect system date/time notification
- consistent modal titles and remove unused lang strings
- move lang, theme, temp units + port to main settings
  - relabelled the UI settings screen as 'UI Advanced Settings'
- offer to unpair child bridges when uninstalling plugins
- offer to set up a child bridge immediately after configuring a new plugin
- lang: clarify cached is removed when unpairing bridge
- make input placeholder colour lighter in light mode
- updates to `pl` language file (#2181, #2189) (@mkz212)
- updates to `th` language file (#2182) (@tomzt)

### Other Changes

- consistent code lint across the server and ui components
- use `vitest` for testing
- no longer use `webpack`
  - the final size of the `npm` package is actually higher with `webpack` than without
- update dependencies, overrides, updated lint
- `.toPromise()` is deprecated, change to `firstValueFrom()`
- fix deprecated `.subscribe()` signature
- HB2 plugins: also check for `>=2` from `engines.homebridge`
- update dependencies - tackle dependabot alerts
- move script files to own folder, improve error catching in `sh` scripts
- use params for text replacements of backup size modal
- variable naming consistency, reduce language string lengths
- pack only necessary `monaco-editor` files
  - this has reduced the unpacked size of the unpacked `npm` package from `~16.6MB` to `~11.0MB`
- fix console errors in some settings modals, update `nestjs` dependencies

### Homebridge Dependencies

- `@homebridge/hap-client` @ `v1.10.2`
- `@homebridge/node-pty-prebuilt-multiarch` @ `v0.11.14`
- `@homebridge/plugin-ui-utils` @ `v1.0.3`

## v4.58.0 (2024-09-08)

- ⚠️ The minimum version of Homebridge needed for the "child bridge extra configuration" functionality is `v1.8.0`. The UI will continue to work with Homebridge `v1.6.0` or later, however it is always recommended to run the latest version of Homebridge anyway.

### UI Changes

- added warning messages for backup files too large to be restored (@NorthernMan54)
- hide node update available icon for synology users
- various updates to widgets:
  - hide the add widget button when the layout is locked
  - only show the settings cog and draggable cursor on bigger screens and when layout is unlocked
  - add config options for:
    - CPU widget: added refresh interval and number of data points to show in the graph
    - Homebridge widget: don't show plugins as up to date until the check has been completed
    - Memory widget: added refresh interval and number of data points to show in the graph
    - Network widget: added refresh interval and number of data points to show in the graph
- updates to `zh-TW` language file (@tasict)
- updates to `de` language file (@Staubgeborener)
- updates to `th` language file (@tomzt)
- updates to `sv` language file (@emilof)
- updates to `pl` language file (@mkz212 + @grzegorz914)
- updates to `uk` language file (@xrust83)
- add `log.maxSize`/`log.truncateSize` options (#2161) (@tjenkinson)
- fix missing translation string in setup wizard
- various ui improvements and code consistency, including:
  - new design for the 'manage version' plugin modal
  - updated language strings in some of the settings modals
  - renamed settings sections to be more descriptive (same functionality)
    - `Remove Single Cached Accessory` → `Remove Single Accessory`
    - `Remove All Cached Accessories` → `Remove All Accessories`
    - `Unpair Bridges / Cameras / TVs / External Accessories` → `Unpair Single Bridge`
    - `Reset Homebridge Accessory` → `Unpair All Bridges`
  - restart Homebridge modal will now appear when closing the unpair single bridge modal (only if at least one bridge is unpaired)
- offer more info about behaviour when disabling a plugin (on disable plugin modal)
- change the 'power options' screen from a modal to a page
- allow child bridge extra configuration in the child bridge modal (requires Homebridge 1.8.0 or above)
- minor adjustments to settings page, add expands
- improve plugin compatibility checker
  - this will now compare your Homebridge and node versions against a version of a plugin you are going to install, rather than the version you currently have installed
  - the check will be run when you are installing a plugin, updating a plugin and installing an alternate version of a plugin

### UI Fixes

- fix html parts in `ca`, `fr` + `sl` language files
- update name of `mobile-web-app-capable` meta tag (from `apple-mobile-web-app-capable`)
- support plugins with dots in their @scope (#2171) (@gtalusan)

### Other Changes

- remove unused language strings from i18n files
- rename instances of `BatteryService` to `Battery`
- update `@ngx-translate/core` and `angular-gridster2`
- make use of `overrides` in the `package.json` files to patch dependency vulnerabilities
- support node 22

### Homebridge Dependencies

- `@homebridge/hap-client` @ `v1.10.2`
- `@homebridge/node-pty-prebuilt-multiarch` @ `v0.11.14`
- `@homebridge/plugin-ui-utils` @ `v1.0.3`

## v4.57.1 (2024-08-26)

### UI Changes

- hide and show config editor action buttons based on current action

### UI Fixes

- fix edge case of hiding child bridge setup (when plugin update is available)
- fix pkg engines, take from installed version not npm

### Other Changes

- remove useless angular `OnInit`s
- created shared global defaults pattern to allow sharing defaults between server and ui (@NorthernMan54)

## v4.57.0 (2024-08-26)

### UI Changes

- show UI messages when node 22 updates available
  - note that Homebridge, the UI, and plugins do not yet need to support Node.js 22
  - update notifications for Node.js 22 will only be shown if you are **already** running Node.js 22
- add a Homebridge v2.0 readiness badge to each installed plugin card with a modal explaining what it means
  - a tick will show if you are running Homebridge v1 and the plugin has been marked as supported v2
  - a cross will show if you are running Homebridge v1 and the plugin has not been marked as supported v2
  - no icon will be shown if you are already running a Homebridge v2 beta version

### Other Changes

- EventEmitter memory leak warnings when you have a significant number of child bridges. (#2087) (@hjdhjd)
- run improved linter on non-typescript files
- remove unused `.prettierrc` file
- updated dependencies
- obtain verified plugin tarballs from `homebridge/verified` repo
- ignore `.cache` folder when creating backup files (@paulk4633)
- add `xterm-addon-web-links` to angular allowed cjs
- fixes for angular build, fix for readiness icon

### Homebridge Dependencies

- `@homebridge/hap-client` @ `v1.10.2`
- `@homebridge/node-pty-prebuilt-multiarch` @ `v0.11.14`
- `@homebridge/plugin-ui-utils` @ `v1.0.3`

## v4.56.4 (2024-06-25)

### Other Changes

- Temporarily add maintainers to package.json to handle NPM schema change (#2080) (@PatrickStankard)

## v4.56.3 (2024-06-22)

### Other Changes

- Check that `pkg.maintainers` is defined before checking its length (#2069) (@PatrickStankard)

## v4.56.2 (2024-04-27)

### Fixed

- shared use of `commander` between homebridge and UI

### Other Changes

- Prepare for tags with prefix of `v`
- Update Discord Webhook
- Update Pre Release Process
- calculate GitHub release name, may differ with v or not

### Homebridge Dependencies

- `@homebridge/hap-client` @ `v1.10.0`
- `@homebridge/node-pty-prebuilt-multiarch` @ `v0.11.12`
- `@homebridge/plugin-ui-utils` @ `v1.0.2`

## v4.56.1 (2024-04-03)

### Bug Fixes

- drop `@homebridge/node-pty-prebuilt-multiarch` to `v0.11.12` (resolves `git` requirement)

### Homebridge Dependencies

- `@homebridge/hap-client` @ `v1.10.0`
- `@homebridge/node-pty-prebuilt-multiarch` @ `v0.11.12`
- `@homebridge/plugin-ui-utils` @ `v1.0.2`

## v4.56.0 (2024-04-02)

### UI Changes

- improve power options button display (#1961) (@mkz212)
- update credits modal with supporters
- add warning to remove-single-cached-accessory (#1985) (@mkz212)
- refactor backup and restore modals, separate items on settings page
- standardise modal sizes
- standardise warning sections on settings modals
- minor adjustments to settings page
- update icons on settings page (#1990) (@mkz212)
- break-word in plugin config (#1993) (@mkz212)
- Fix crash with missing homepage package.json property (#2013) (@regaw-leinad)
- improve ui of settings page (#2016) (@mkz212)
- improve ui of settings page (#2026) (@mkz212)
- remove mdns interface tooltips
- network interface widget: custom interface
- fix status widget graphs
- add 'report an issue' link to plugin menu
- configurable action button class on confirm component
- refactor widget settings view with styled checkboxes
- refactor accessory info view with styled checkboxes
- remove NPM/GitHub icons from plugin modals
- refactor user add/edit with styled checkboxes
- hide plugin logs menu item when plugin is disabled
- refactor add room button and modal

### Translation Changes

- updates to uk.json language file (#1978) (#1979) (@xrust83)
- updates to th.json language file (#1982) (@tomzt)
- updates to fr.json language file (#1991) (@SonnyT72)
- updates to ja.json language file (@yima0913)
- Correct slow restart message (#2006) (@jamieburchell)
- updates to es.json language file (#2020) (@AxelDreemurr)

### Other Changes

- improve GitHub actions
- fixed Environment Info selection on bug and support templates
- add wiki change request issue template
- removed force of earlier version of `bonjour-service` as a fix has been implemented in latest version
- updated release drafter template so releases do not start with a `v`
- updated special plugin lists
- check local dir for homebridge when running dev
- dependency updates
- update `@homebridge/` dependencies
- standardise CHANGELOG to same as `homebridge`
- standardise README to same as other hb repos

## v4.55.1 (2024-01-07)

### Bug Fixes

- Force earlier version of `bonjour-service` to resolve [#1973](https://github.com/homebridge/homebridge-config-ui-x/issues/1973) and [#1975](https://github.com/homebridge/homebridge-config-ui-x/issues/1975)
  - **If you experienced this issue, we would recommend you go into Homebridge Setting and turn off Homebridge 'Insecure' Mode (Enable Accessory Control) before upgrading**, after you upgrade you can re-enable.

### Translation Changes

- updates to fr.json language file (#1974) (@SonnyT72)

### Other Changes

- attach artifacts to workflows
- update issue templates

## v4.55.0 (2024-01-06)

### UI Changes

- Add plugin log download button
- Improve plugin card hyperlinks (#1918) (@jsiegenthaler)
- Download logs option for when a plugin install/update/uninstall fails
- revise system information icons (os/node)
- accessory title fix (lights + windows) (#1933) (@mkz212)
- improve spacing in plugin card
- more items in homebridge settings
- confirm restart after updating Homebridge instead of automatically restarting
- improve child bridge sing/plu in dropdown
- move backup/restore + users to hb settings
- move hb/ui settings to main menu
- create standard settings page + link at top
- small changes to plugin card (based on feedback)
- fix overflow in markdown changelog
- plugin card updates
- added credits link in status footer and modal for credits
- added more `aria-label` attributes to buttons to improve accessibility
- add link to homebridge wiki in logs on plugin action error
- allow fan/fanv2 rotation speed to be a different unit than percentage
- improve plugin sorting, with actionable plugins at the top
- fix footer paddings for mobile and desktop (#1956) (@mkz212)
- no need to restart if updating disabled plugin
- standardise update modal header

### Translation Changes

- updates to pl.json language file (#1929) (@mkz212)
- updates to de.json language file (@Staubgeborener)
- updates to fr.json language file (@SonnyT72)
- updates to de.json language file (#1953) (@Staubgeborener)
- updates to pl.json language file (#1954) (@mkz212)

### Other Changes

- add `passport` as dependency to BE
- revert ngx-monaco-editor dependency update
- ui: update to angular v15
- improve GitHub actions
- Fix for backup service including npm's cache (#1949) (@sapireli)
- updated dependencies
- ignore `.venv` in hb backup files
- updated Discord Webhooks so notifications are seperated for `release` and `pre-release`
- update maximum file upload size to 25mb

## v4.54.2 (2024-01-02)

### Bug Fixes

- Missing "passport" package from Synology builds - https://github.com/homebridge/homebridge-syno-spk/issues/141

## v4.54.1 (2023-12-08)

### Bug Fixes

- Restore missing 'set up child bridge' option on plugin card when system doesn't automatically recommend it
- Fix artifact attachment GitHub workflow

### Other Changes

- Do not attach artifacts to GitHub releases if the tarball is smaller than 10MB

## v4.54.0 (2023-12-05)

Merry Christmas and Happy Holidays to all our users celebrating later this month! :christmas_tree:

### Notable Changes

- Homebridge UI removed from the plugins page
  - Status and update notifications moved to the status page (next to / under Homebridge itself)
  - UI settings is accessible from the main menu
- Various changes to the plugin cards
  - Plugin settings now accessible from the plugin card menu, called 'Config'
  - Icons: plugin devs can request an icon for their verified plugin at:
    - https://github.com/homebridge/plugins/issues/new/choose

### UI Changes

- add power options modal (#1820)
- remove hb-ui card from plugins page (#1830)
- add some support links (#1833)
- add plugin logs feature (#1834)
- update module headers (#1836)
- add plugin homepage link to UI settings screen
- add icons to main menu
- Add All Config Options to UI Settings (#1838)
- add spanner settings icons to hb+ui on status
- add modal to explain unverified plugin status
- refactor main page sub-icons
- add new concept for plugin card with icons
- always show 'Accessories' tab to show issue in UI if insecure mode is not enabled
- for plugins that don't have a GitHub domain homepage, try parsing the bugs URL to be able to obtain release information

_Thanks to @mkz212 for his contributions to the UI_

### Translation Changes

- Add missing DE translations for child bridges (#1825) (@jsiegenthaler)

_Also thanks to @mkz212 and @Staubgeborener for their contributions to the translation files_

### Other Changes

- update GitHub release workflow (#1818)
- add generic restart hb modal, future use (#1821)
- Add Raspberry Pi 5 to list of Pi devices in bug-report template (#1824) (@jsiegenthaler)
- add api work for plugin icons
- update dependencies
- save bugs link as part of `IPackageJson` type

## v4.53.0 (2023-11-24)

Happy Thanksgiving to our American friends! :turkey:

- ⚠️ The minimum version of Homebridge needed for this version of UI is `v1.6.0`. If you are running a lower version of Homebridge, you should consider updating before installing this UI update.

### UI Changes

- Add Child Bridge Pin Code (#1739)
- standardise modal footers (#1753)
- Fix table width, avoid overflow (#1758) (@jsiegenthaler)
- add UI details to status widget (#1789)
- modal pics + node update modal (#1806)

### Translation Changes

- **i18n:** Update fr.json (#1705) (@SonnyT72)

### Other Changes

- Add Alpha Releases (#1740)
- update dependencies (#1745)
- update GitHub release workflow (#1746)
- ui lint sort imports and exports (#1750)
- update lang sync - remove old translations (#1751)
- various code improvements + simplifications (#1754)
- remove node 11 polyfill from self-check (#1777)
- remove old hb checks, import functions directly (#1780)
- stricter lint rules in api and ui (#1783)
- graceful fail when issue with node dist list response (#1800)
- Update node-pty-prebuilt-multiarch to 0.11.12

## v4.52.3 (2023-11-14)

### Bug Fixes

- Fixes for #1698, update-node failing with npm not found

## v4.52.2 (2023-11-11)

### Notable Changes

- Prevent the UI from updating when running an unsupported version of Node.js
  - This mimics the behaviour of updating Homebridge itself
  - The option of 'Update Anyway' will still appear for other plugins when running an unsupported version of Node.js
  - GLIBC Version is now cached
- When uninstalling a plugin, it will also be removed from the disabled plugin list if it was previously disabled

### UI Changes

#### General

- Fixed icon widths throughout UI
- Updated menu (thanks [@mkz212](https://github.com/mkz212)!)
  - Added links to main dropdown menu: 'Logs' and 'Restart Homebridge' + reordered list
  - Changed the menu layout order
  - Made the dropdown darker in dark mode ([#1660](https://github.com/homebridge/homebridge-config-ui-x/pull/1660))
  - Username is now displayed by logout Menu option

#### Status Page

- Updated default layout
- **System Information Widget**
  - Update ordering of rows
  - Added `Node.js Path` and `Plugin Path` rows
  - Added alert icon and modal when running an older OS that cannot update to Node.js 18/20
  - Added alert icon and modal when not running in service mode
- **Homebridge Widget**
  - Added ability to scroll Homebridge widget ([#1651](https://github.com/homebridge/homebridge-config-ui-x/pull/1651))
  - 'Update available' icons are now up-arrows to match plugins page

#### Plugins Page

- Enhanced the 'Restart Homebridge Now' modal to now Show 'Restart Child Bridges' modal after any plugin update if that plugin is set up as a child bridge
- Change plugin options dropdown icon to vertical ellipsis for consistency with restart Homebridge icon in top menu
- Move plugin homepage link to plugin options dropdown
- Move Homebridge UI API link to plugin options dropdown
- Hide 'Donate' and 'Verified' text (on plugin tiles) on small screens
- 'Verified' text on plugin tile now opens a modal rather than linking to Homebridge wiki
- When `Update Availble`/`Beta Update Available` are available an arrow icon is now displayed by Plugin menu icon
- Added icons to plugin statuses: 'Installed' and 'Not Installed'

### i18n Changes

- The following new language strings have been added to each language file - calling on all our translators to continue your hard work!
  - ADDED:
    - `child_bridge.label_child_start`
    - `child_bridge.label_child_stop`
    - `menu.hbrestart.confirm_button`
    - `menu.hbrestart.confirmation`
    - `menu.hbrestart.title`
    - `menu.linux.label_logs`
    - `plugins.button_api_documentation`
    - `plugins.button_homepage`
    - `plugins.manage.child_bridge_button_restart_now`
    - `plugins.manage.child_bridge_button_restart_now_one`
    - `plugins.manage.child_bridge_restart_success`
    - `plugins.manage.child_bridge_restart_failed`
    - `plugins.manage.message_thanks_for_updating_restart_child_bridges`
    - `plugins.manage.modal_verified_cta`
    - `plugins.manage.modal_verified_message`
    - `plugins.manage.modal_verified_title`
    - `plugins.node_update_homebridge_ui_upgrade_and_try_again`
    - `status.widget.systeminfo.label_disabled`
    - `status.widget.systeminfo.label_enabled`
    - `status.widget.systeminfo.label_glibc_warning`
    - `status.widget.systeminfo.label_no`
    - `status.widget.systeminfo.label_nodejs_path`
    - `status.widget.systeminfo.label_yes`
    - `status.widget.systeminfo.modal_glibc_cta`
    - `status.widget.systeminfo.modal_glibc_message`
    - `status.widget.systeminfo.modal_glibc_title`
    - `status.widget.systeminfo.modal_servicemode_cta`
    - `status.widget.systeminfo.modal_servicemode_message`
    - `status.widget.systeminfo.modal_servicemode_title`
  - UPDATED:
    - `plugins.manage.message_thanks_for_updating_restart`
    - `plugins.donate.message_learn_more`
    - `status.message_code_scan_instructions`
- **i18n:** Update pl.json ([#1633](https://github.com/homebridge/homebridge-config-ui-x/pull/1633))
- **i18n:** Update fr.json ([#1629](https://github.com/homebridge/homebridge-config-ui-x/pull/1629))
- **i18n:** Update es.json (Improves Spanish localization) ([#1632](https://github.com/homebridge/homebridge-config-ui-x/pull/1632))

### Other Changes

- Updated dependencies, including `@homebridge/node-pty-prebuilt-multiarch` to `0.11.10` (thanks [@NorthernMan54](https://github.com/NorthernMan54)!)

## v4.52.1 (2023-11-04)

### Other Changes

- **i18n:** Update de.json ([#1627](https://github.com/homebridge/homebridge-config-ui-x/pull/1627))

### Bug Fixes

- Fix text in post-plugin-update modal which wasn't showing translated strings properly
- Revert HomeKit code formatting change

## v4.52.0 (2023-11-04)

### Notable Changes

- Show UI and plugin updates for newer beta versions when already running a beta version of the plugin
  - Note: this only works when a plugin uses a `beta` NPM tag for beta releases
- Show 'Restart Homebridge Now' modal (with additional messaging for child bridges) after any plugin update, not just the UI
- Update HomeKit Setup Code Format: 1234-5678, making it more consistent with the Home App [#1612](https://github.com/homebridge/homebridge-config-ui-x/issues/1612)

### i18n Changes

- The following new language strings have been added/updated to each language file - calling on all our translators to continue your hard work!
  - ADDED:
    - `plugins.manage.label_release_notes`
    - `plugins.manage.label_release_notes_beta`
    - `plugins.manage.message_thanks_for_updating_restart`
    - `plugins.status_update_beta_available`
  - UPDATED:
    - `plugins.manage.message_thanks_for_updating`

### Other Changes

- `hb-service` will now refuse to install `node` versions less than `16.18.0`
- Plugin node warning screen will appear when running a version of `node` lower than `18.15.0` (bumped up from `14.15.0`)
- UI node warning screen will appear when running a version of `node` lower than `18.15.0` (bumped up from `10.17.0`)
- Obtain correct beta branch name for Homebridge (and UI) ([#212b3eb](https://github.com/homebridge/homebridge-config-ui-x/commit/212b3eb1d5cb3ccda01fe2c3be711b80af4d5bf6))
- Rename pre-release npm tag from `test` to `beta` for consistency with other Homebridge repositories ([#86ea73f](https://github.com/homebridge/homebridge-config-ui-x/commit/86ea73ffd0b35f372a164ee42e17a996905cffb6))
- Updated dependencies
- Update `@homebridge/node-pty-prebuilt-multiarch` to version v0.11.8 (updated build process and back-level support for Synology DSM devices)

## v4.51.2 (2023-10-27)

### Bug Fixes

- Improved guard rails around the Node.js 20 update for environments that can not support Node.js 20 (#1604)
- Include commentary in the release notes about the possibility of needing to run `sudo hb-service rebuild` after updating, and how to determine if your system is compatible with Node.js 20.

## v4.51.1 (2023-10-25)

### Bug Fixes

- Blocks update-node from updating to version 20 on versions of Linux that don't support it and prevents this issue `node: /usr/lib/arm-linux-gnueabihf/libstdc++.so.6: version 'GLIBCXX_3.4.26' not found (required by node)` ([#3453](https://github.com/homebridge/homebridge/issues/3453))
- Fix for unable to update NodeSource based Node.js version ([#1603](https://github.com/homebridge/homebridge-config-ui-x/pull/1603))
- Colon Markdown emojis are not parsed as they are on GitHub ([#1601](https://github.com/homebridge/homebridge-config-ui-x/pull/1601))
- Prevent tooltip from displaying after Node.js modal ([#1600](https://github.com/homebridge/homebridge-config-ui-x/pull/1600))

## v4.51.0 (2023-10-23)

### Notable Changes

- **Node Support**

  - ⚠️ Node 16 has reached end-of-life and is no longer supported by the Homebridge UI.
    - Starting with v4.51.0, the Homebridge UI will no longer work with Node 16, only Node 18 and 20
    - Homebridge UI follows the same Node support schedule as Homebridge. See the [How-To-Update-Node.js](https://github.com/homebridge/homebridge/wiki/How-To-Update-Node.js) page in the Homebridge wiki for more information

- **Plugins**
  - Use plugin display name if available (#1582)

### Other Changes

- **System:**
  - Fixes for `Script https://deb.nodesource.com/setup_X is now deprecated` ( #1586 #1560 #1589 )
  - Updated backend dependencies (#1571 and #1569)
  - Updated frontend dependencies (#1572)
  - Update @homebridge/node-pty-prebuilt-multiarch to version v0.11.7 ( Node 20 Support and upstream refresh )

## v4.50.6 (2023-09-28)

### Bug Fixes

- **System:** Update comparison to timing safe ([1535](https://github.com/homebridge/homebridge-config-ui-x/pull/1535))

### Other Changes

- **i18n:** Update pt.json ([1503](https://github.com/homebridge/homebridge-config-ui-x/pull/1520))
- **i18n:** Use verb form for buttons and menu items ([1533](https://github.com/homebridge/homebridge-config-ui-x/pull/1533))
- **i18n:** Wait for custom UI ([1526](https://github.com/homebridge/homebridge-config-ui-x/pull/1526))
- Updated npm dependencies

## v4.50.5 (2023-08-19)

### Notable Changes

- **Plugins:** Add singular plug-in label ([1458](https://github.com/homebridge/homebridge-config-ui-x/pull/1477))

### Bug Fixes

- **System:** Fixed nested arrays settings ([1511](https://github.com/homebridge/homebridge-config-ui-x/pull/1511))
- **Plugins:** Homebridge UI now Waits for custom UI ([1523](https://github.com/homebridge/homebridge-config-ui-x/pull/1523))

### Other Changes

- **i18n:** Document the default port/address that you can access the UI in your web browser
- **i18n:** Improve translations ([1459](https://github.com/homebridge/homebridge-config-ui-x/pull/1459))
- **i18n:** Update zh-CN.json ([1503](https://github.com/homebridge/homebridge-config-ui-x/pull/1503))

## v4.50.4 (2023-05-12)

### Notable Changes

- **System:** Updates to workflow release process

## v4.50.3 (2023-05-12)

### Notable Changes

- **System:** Transfer of homebridge-config-ui-x support to the homebridge community. Tks Oznu for your efforts on this package.

### Bug Fixes

- **Backups:** Restore never starts on version 4.50.2 ([#1457](https://github.com/homebridge/homebridge-config-ui-x/issues/1457))
- **System:** hb-service update-node issue: Stops homebridge from starting ([#106](https://github.com/homebridge/homebridge-raspbian-image/issues/106))

### Other Changes

- **i18n:** No apostrophe in possessive "its" ([1450](https://github.com/homebridge/homebridge-config-ui-x/pull/1450))
- **i18n:** Update de.json ([1477](https://github.com/homebridge/homebridge-config-ui-x/pull/1477))

## v4.50.2 (2022-11-10)

### Notable Changes

- **Homebridge:** Add systemd-resolved Advertiser to UI ([#1430](https://github.com/oznu/homebridge-config-ui-x/pull/1430))

### Bug Fixes

- **Backups:** Backups now ignore symlinks, sockets, pipes etc.

## v4.50.1 (2022-08-09)

### Bug Fixes

- **Dashboard**: Fix an issue displaying the log viewer and terminal widgets on Chrome > 104 ([#1400](https://github.com/oznu/homebridge-config-ui-x/issues/1400))
- **Backups:** Fixed an issue restoring backups when the Homebridge storage directory is a symbolic link
- **Backups:** All symbolic links are de-referenced when performing a backup (the raw symlink is backed up, not what it pointed to)

### Other Changes

- **i18n:** Improvements to Ukrainian language translations ([#1390](https://github.com/oznu/homebridge-config-ui-x/pull/1390))
- **i18n:** Improvements to French language translations ([#1393](https://github.com/oznu/homebridge-config-ui-x/pull/1393))
- **i18n:** Improvements to Spanish language translations ([#1396](https://github.com/oznu/homebridge-config-ui-x/pull/1396))
- **i18n:** Improvements to German language translations ([#1399](https://github.com/oznu/homebridge-config-ui-x/pull/1399))

## v4.50.0 (2022-07-16)

### Breaking Changes

- Node.js v14.15.0 or later is **REQUIRED** - See [How To Update Node.js](https://homebridge.io/w/JTKEF)
- Dropped support for Node.js versions prior to v14. Do not update to this version if you are not running v14.15.0 or later

### Other Changes

- **i18n:** Improvements to Swedish language translations ([#1380](https://github.com/oznu/homebridge-config-ui-x/pull/1380))
- **i18n:** Improvements to Polish language translations ([#1389](https://github.com/oznu/homebridge-config-ui-x/pull/1389))
- Updated npm dependencies

### Bug Fixes

- **Backups:** Exclude `.npmrc` files from backups
- **Plugins:** A plugin with a [custom user interfaces](https://github.com/homebridge/plugin-ui-utils) will have it's optional `customUiPath` property re-evaluated when the package version changes ([#1379](https://github.com/oznu/homebridge-config-ui-x/issues/1379))
- **Plugins:** Prevent a plugin using symlink to define a `customUiPath` outside it's root directory
- **Plugins:** Changed "install previous version" to "Install Alternate Version" ([#1385](https://github.com/oznu/homebridge-config-ui-x/issues/1385))
- **Auth:** Fixed form validation for autofilled username and password ([#1388](https://github.com/oznu/homebridge-config-ui-x/issues/1388))

## v4.49.0 (2022-07-08)

### Notable Changes

- **Plugins** Faster, and hopefully more reliable, updater and installer for [Verified Homebridge Plugins](https://homebridge.io/w/Verified-Plugins) exclusively on the following platforms:
  - Debian-based Linux (via apt package): requires apt package update (=>1.0.27)
  - Docker: requires image update (=>2022-07-08)
  - Synology DSM 7: requires package update via DSM Package Center (=>3.0.7)
  - If the new install / update process fails, it will automatically fall back to using the standard `npm` update method

### Other Changes

- **i18n:** Improvements to Italian language translations ([#1373](https://github.com/oznu/homebridge-config-ui-x/pull/1373))
- **i18n:** Improvements to Korean language translations ([#1374](https://github.com/oznu/homebridge-config-ui-x/pull/1374))
- **i18n:** Improvements to Korean language translations ([#1375](https://github.com/oznu/homebridge-config-ui-x/pull/1375))

### Bug Fixes

- **Backups:** Fixed an issue that could prevent backups being created on Synology DSM due to not being able to read the `#recycle` directory
- **System:** Set a 60-second timeout on the pre-start job to clean up stale temporary npm directories on Linux running via `hb-service`; this should fix the errors some users were seeing when the task took more than the 90 seconds systemd allows by default ([#1371](https://github.com/oznu/homebridge-config-ui-x/issues/1371))

## v4.48.1 (2022-06-24)

### Notable Changes

- **System** Faster, and hopefully more reliable, updater for the Homebridge UI on macOS, Linux, Docker and FreeBSD
  - This will only apply to updates after v4.48.0, not updating to v4.48.0
  - If the new update process fails, it will fall back to using the standard `npm` update method automatically
  - Linux (via apt package): requires apt package update (=>1.0.25)
  - Linux / macOS / FreeBSD (setup via `hb-service install`): no changes required
  - Docker: may require image update (=>2022-06-24)
  - Synology DSM 7: requires package update via DSM Package Center (=>3.0.5)

### Other Changes

- **i18n:** Improvements to Thai language translations ([#1364](https://github.com/oznu/homebridge-config-ui-x/pull/1364))

## v4.47.0 (2022-06-15)

### Notable Changes

- **Auth:** Login wallpaper is now a solid colour matching the users current theme, custom wallpaper images are still used if configured
- **System:** Stale temporary npm directories that prevent the UI and other plugins from updating (`npm ERR! code ENOTEMPTY`) will be removed when doing a full service restart for users running on Linux with [`hb-service`](https://github.com/oznu/homebridge-config-ui-x/wiki/Homebridge-Service-Command)

### Other changes

- **i18n:** Improvements to Thai language translations ([#1354](https://github.com/oznu/homebridge-config-ui-x/pull/1354))
- **i18n:** Improvements to Polish language translations ([#1361](https://github.com/oznu/homebridge-config-ui-x/pull/1361))

### Bug Fixes

- **Dashboard:** Fix some font size scaling issues ([#1360](https://github.com/oznu/homebridge-config-ui-x/issues/1360))

## v4.46.0 (2022-05-27)

### Notable Changes

- **System:** [@ohmantics](https://github.com/ohmantics) added FreeBSD support to [`hb-service`](https://github.com/oznu/homebridge-config-ui-x/wiki/Homebridge-Service-Command) ([#1349](https://github.com/oznu/homebridge-config-ui-x/pull/1349))
  - Users running FreeBSD can now set up Homebridge as a service using the `hb-service install` command
  - Also supports running inside TrueNAS Jails (tested with a FreeBSD 13.1 Jail)

### Bug Fixes

- **Backups:** Fixed a bug preventing the storage directory from being backed up when it was a symbolic link
- **Plugins:** Allow the modal to be closed when a plugin install or upgrade fails

## v4.45.0 (2022-05-21)

### Notable Changes

- **Plugins:** [Child bridge](https://github.com/homebridge/homebridge/wiki/Child-Bridges) status and controls now appear on the plugin tile
  - If a plugin has multiple child bridges, the status indicator shows the least favourable status
  - Clicking the restart button on the plugin tile will restart all the plugin's child bridges

The following features have been added, but will not be active until the **upcoming** release of Homebridge v1.5.0 is installed:

- **Plugins:** If a child bridge is not paired with HomeKit, a pairing icon will show on the plugin tile
- **Plugins:** Add ability to stop / start a plugin's child bridges
- **Plugins:** When disabling a plugin, any of its child bridges will be stopped
- **Plugins:** When enabling a plugin, any of its child bridges already registered in the current Homebridge process will be re-started

### Other changes

- **Plugins:** Prevent closing the modal when a plugin install or update is in progress
- **i18n:** Improvements to Czech language translations ([#1343](https://github.com/oznu/homebridge-config-ui-x/pull/1343))
- **i18n:** Improvements to German language translations ([#1345](https://github.com/oznu/homebridge-config-ui-x/pull/1345))
- **i18n:** Improvements to Polish language translations ([#1125](https://github.com/oznu/homebridge-config-ui-x/pull/1125))

### Bug Fixes

- **Backups:** If a backup fails, the temporary directory it created is removed

## v4.44.1 (2022-05-14)

### Bug Fixes

- **Auth:** Fix a bug that prevented the 2FA prompt from showing up when logging in

## v4.44.0 (2022-05-13)

### Notable Changes

- **System:** Notify users running on a Raspberry Pi if their device is reporting under-voltage events
- **System:** Added a first time setup wizard that allows user to create a Homebridge UI user account or restore from an existing backup
- **Auth:** The default credentials of **admin** / **admin** are no longer set for new installs

### Other changes

- **i18n:** Improvements to Italian language translations ([#1333](https://github.com/oznu/homebridge-config-ui-x/pull/1333))
- **i18n:** Improvements to Indonesian language translations ([#1336](https://github.com/oznu/homebridge-config-ui-x/pull/1336))

## v4.43.3 (2022-05-07)

### Bug Fixes

- **Plugins:** Fixed a bug where local environment variables were stripped from the server side scripts of custom plugin user interfaces ([oznu/homebridge-syno-spk#85](https://github.com/oznu/homebridge-syno-spk/issues/85))

### Other changes

- **i18n:** Improvements to Dutch language translations ([#1330](https://github.com/oznu/homebridge-config-ui-x/pull/1330))

## v4.43.2 (2022-04-29)

### Other Changes

- **i18n:** Improvements to German language translations ([#1319](https://github.com/oznu/homebridge-config-ui-x/pull/1319))
- **Dashboard:** Start showing Node.js update warning icon for users running < Node.js v14.15.0
- **Dashboard:** Removed npm version from the System Information widget
- **System:** Changes to support Homebridge `apt` package installation
- **System:** Fresh installations on Linux will have the default mdns advertiser set to `avahi` if the `avahi-daemon` service is running

## v4.43.1 (2022-04-23)

### Bug Fixes

- **UI:** Fixed a bug preventing modals from closing correctly ([#1317](https://github.com/oznu/homebridge-config-ui-x/issues/1317))

### Other Changes

- **System:** The [`hb-service update-node`](https://github.com/oznu/homebridge-config-ui-x/wiki/Homebridge-Service-Command#update-nodejs) command will now check glibc v2.28 or later is present on Linux systems before allowing an update to Node.js 18+
- **System:** The [`hb-service update-node`](https://github.com/oznu/homebridge-config-ui-x/wiki/Homebridge-Service-Command#update-nodejs) will now check for macOS 10.15 Catalina or later before allowing an update to Node.js 18+

## v4.43.0 (2022-04-14)

### Notable Changes

- **Dashboard:** New "Network Activity" widget option added by [@seidnerj](https://github.com/seidnerj) ([#1292](https://github.com/oznu/homebridge-config-ui-x/pull/1292))

### Other Changes

- **i18n:** Improvements to Portuguese language translations ([#1282](https://github.com/oznu/homebridge-config-ui-x/pull/1282))
- **i18n:** Fixed typo ([#1315](https://github.com/oznu/homebridge-config-ui-x/issues/1315))
- **Accessory Control:** Fix alignment of light sensor tile information ([#1285](https://github.com/oznu/homebridge-config-ui-x/pull/1285))
- **Accessory Control:** Fix light sensor rounding ([#1295](https://github.com/oznu/homebridge-config-ui-x/pull/1295))
- **Accessory Control:** Fix a bug where the battery service could display the charge level as null ([#1269](https://github.com/oznu/homebridge-config-ui-x/issues/1269))
- **System:** The `hb-service update-node` command now works on the [native Homebridge Synology DSM Package](https://github.com/oznu/homebridge-syno-spk) (via integrated terminal only)
- Updated npm dependencies

## v4.42.0 (2022-01-20)

### Notable Changes

- **i18n:** Hebrew (he) language added by [@blackcolt](https://github.com/blackcolt) ([#1258](https://github.com/oznu/homebridge-config-ui-x/pull/1258))
- **Accessory Control:** [@Feilner](https://github.com/Feilner) added support for Smoke Sensor accessory types ([#1263](https://github.com/oznu/homebridge-config-ui-x/issues/1263))
- **Homebridge:** Added the ability to select the `avahi` mdns advertiser when running Homebridge 1.4.x or later on Linux based systems ([#1266](https://github.com/oznu/homebridge-config-ui-x/issues/1266))

### Other Changes

- **i18n:** Improvements to French language translations ([#1260](https://github.com/oznu/homebridge-config-ui-x/pull/1260))
- Minor changes to support a native Homebridge Synology DSM Package

## v4.41.5 (2021-12-18)

### Bug Fixes

- Fixed a type error on startup on low powered ARM devices (such as the Raspberry Pi Zero W) ([#1251](https://github.com/oznu/homebridge-config-ui-x/issues/1251))

### Other Changes

- Accessibility improvements ([#1226](https://github.com/oznu/homebridge-config-ui-x/issues/1226))
- Increase timeout for requests made to npm from 5 seconds to 10 seconds.

## v4.41.4 (2021-12-12)

### Other Changes

- **System:** Updated the [`hb-service update-node`](https://github.com/oznu/homebridge-config-ui-x/wiki/Homebridge-Service-Command#update-nodejs) command to allow updating Node.js on Apple M1 ([#1246](https://github.com/oznu/homebridge-config-ui-x/issues/1246))
- Updated npm dependencies

## v4.41.3 (2021-11-25)

### Bug Fixes

- **System:** Added a fix to the [`hb-service update-node`](https://github.com/oznu/homebridge-config-ui-x/wiki/Homebridge-Service-Command#update-nodejs) command to prevent it breaking npm when upgrading from Node 14 to 16

### Other Changes

- **i18n:** Improvements to Ukrainian language translations ([#1197](https://github.com/oznu/homebridge-config-ui-x/pull/1197))
- **i18n:** Improvements to Thai language translations ([#1200](https://github.com/oznu/homebridge-config-ui-x/pull/1200))
- **i18n:** Improvements to Traditional Chinese language translations ([#1240](https://github.com/oznu/homebridge-config-ui-x/pull/1240))
- **Plugins:** The following features have been added to assist plugin developers building [custom plugin user interfaces](https://github.com/homebridge/plugin-ui-utils):
  - The "loading" spinner is now correctly shown on top of schema generated forms ([#1198](https://github.com/oznu/homebridge-config-ui-x/pull/1198))

## v4.41.2 (2021-07-30)

### Other Changes

- **i18n:** Ukrainian (uk) language added by [@xrust83](https://github.com/xrust83) ([#1190](https://github.com/oznu/homebridge-config-ui-x/pull/1190))
  - The Homebridge UI is now available in 26 different languages!
- **i18n:** Improvements to Thai language translations ([#1159](https://github.com/oznu/homebridge-config-ui-x/pull/1159))
- **i18n:** Improvements to Italian language translations ([#1166](https://github.com/oznu/homebridge-config-ui-x/pull/1166))
- Updated npm dependencies

## v4.41.1 (2021-04-27)

### Other Changes

- **i18n:** Improvements to Catalan language translations ([#1138](https://github.com/oznu/homebridge-config-ui-x/pull/1138))
- **i18n:** Improvements to Brazilian Portuguese language translations ([#1139](https://github.com/oznu/homebridge-config-ui-x/pull/1139))
- **i18n:** Improvements to Thai language translations ([#1141](https://github.com/oznu/homebridge-config-ui-x/pull/1141))
- **i18n:** Improvements to Simplified Chinese language translations ([#1153](https://github.com/oznu/homebridge-config-ui-x/pull/1153))
- **Accessory Control:** Updated accessory categories ([#1154](https://github.com/oznu/homebridge-config-ui-x/issues/1154))
- **System:** Preliminary support for Node.js 16 (please continue to use Node.js v14.16.1 LTS for now)

## v4.41.0 (2021-03-22)

## Notable Changes

- **Dashboard:** The Homebridge status shown on the dashboard will now instantly reflect the current Homebridge status
  - As additional status of **_Starting_** has been added, which is shown when the Homebridge process has been spawned, but not yet fully loaded
  - These changes will only be enabled when combined with [`hb-service`](https://github.com/oznu/homebridge-config-ui-x/wiki/Homebridge-Service-Command) and Homebridge v1.3.3 or later

### Other Changes

- **i18n:** Thai (th) language added by [@tomzt](https://github.com/tomzt) ([#1114](https://github.com/oznu/homebridge-config-ui-x/pull/1114))
  - The Homebridge UI is now available in 25 different languages!
- **i18n:** Improvements to Slovenian language translations ([#1116](https://github.com/oznu/homebridge-config-ui-x/pull/1116))
- **i18n:** Improvements to Indonesian language translations ([#1117](https://github.com/oznu/homebridge-config-ui-x/pull/1117))
- **i18n:** Improvements to French language translations ([#1121](https://github.com/oznu/homebridge-config-ui-x/pull/1121))
- **i18n:** Improvements to Spanish language translations ([#1122](https://github.com/oznu/homebridge-config-ui-x/pull/1122))
- **i18n:** Improvements to Portuguese language translations ([#1124](https://github.com/oznu/homebridge-config-ui-x/pull/1124))
- **i18n:** Improvements to Polish language translations ([#1125](https://github.com/oznu/homebridge-config-ui-x/pull/1125))
- **i18n:** Improvements to German language translations ([#1127](https://github.com/oznu/homebridge-config-ui-x/pull/1127))
- **i18n:** Improvements to English language translations ([#1130](https://github.com/oznu/homebridge-config-ui-x/pull/1130))
- **i18n:** Improvements to Traditional Chinese language translations ([#1133](https://github.com/oznu/homebridge-config-ui-x/pull/1133))
- **i18n:** Improvements to Simplified Chinese language translations ([#1135](https://github.com/oznu/homebridge-config-ui-x/pull/1135))

### API Changes

- The `/api/status/homebridge` endpoint can now return an additional status of `pending`.

## v4.40.0 (2021-03-08)

### Notable Changes

- **Accessory Control:** [@Feilner](https://github.com/Feilner) added support for **Humidifier** / **Dehumidifier** accessory control in the UI ([#1100](https://github.com/oznu/homebridge-config-ui-x/pull/1100))

### Other Changes

- **Plugins:** Better checking for release notes before an update ([#1103](https://github.com/oznu/homebridge-config-ui-x/pull/1103))
- **System:** Handle the server time being different from the client (browser) time
- **i18n:** Improvements to French language translations ([#1110](https://github.com/oznu/homebridge-config-ui-x/pull/1110))
- **i18n:** Improvements to Polish language translations ([#1111](https://github.com/oznu/homebridge-config-ui-x/pull/1111))
- **i18n:** Improvements to Portuguese language translations ([#1112](https://github.com/oznu/homebridge-config-ui-x/pull/1112))

## v4.39.1 (2021-02-25)

### Other Changes

- **i18n:** Improvements to Polish language translations ([#1078](https://github.com/oznu/homebridge-config-ui-x/pull/1078))
- **i18n:** Improvements to Spanish language translations ([#1079](https://github.com/oznu/homebridge-config-ui-x/pull/1079))
- **i18n:** Improvements to German language translations ([#1081](https://github.com/oznu/homebridge-config-ui-x/pull/1081),[#1090](https://github.com/oznu/homebridge-config-ui-x/pull/1090))
- **i18n:** Improvements to French language translations ([#1084](https://github.com/oznu/homebridge-config-ui-x/pull/1084))
- **i18n:** Improvements to Catalan language translations ([#1087](https://github.com/oznu/homebridge-config-ui-x/pull/1087))
- **i18n:** Improvements to Portuguese language translations ([#1094](https://github.com/oznu/homebridge-config-ui-x/pull/1094))
- **i18n:** Improvements to Dutch language translations ([#1095](https://github.com/oznu/homebridge-config-ui-x/pull/1095))
- **Plugins:** Plugin install/update/uninstall logs are now more readable on mobile devices ([#1097](https://github.com/oznu/homebridge-config-ui-x/issues/1097))

### Bug Fixes

- Fixed an issue where Homebridge accessories were not showing up in the UI after upgrading to Homebridge v1.3.x ([#1093](https://github.com/oznu/homebridge-config-ui-x/issues/1093))
- Fixed an issue where some valid network interfaces were not showing up in the network interface selector ([#1096](https://github.com/oznu/homebridge-config-ui-x/issues/1096))
- Fixed an issue running the UI on Linux systems without outdated `libstdc++` libraries ([#1086](https://github.com/oznu/homebridge-config-ui-x/issues/1086))

## v4.39.0 (2021-02-15)

### Other Changes

- **Plugins:** Added the ability to view and edit the raw JSON config for an individual plugin (accessed via the spanner drop down on the plugin tile, non-mobile devices only)
- **Plugins:** Limited the plugin update check concurrency to the number of CPU cores, this should reduce the chance of an update check timeout for users on low powered devices (such as the Raspberry Pi Zero W) ([#1020](https://github.com/oznu/homebridge-config-ui-x/issues/1020))
- **Backups:** Scheduled backups now happen at a random time between 12am and 6am in your server's local timezone (instead of 1:15am) - the next backup time will be shown in the UI on the Scheduled Backups modal ([#1020](https://github.com/oznu/homebridge-config-ui-x/issues/1020))
- **i18n:** Improvements to Simplified Chinese language translations ([#1062](https://github.com/oznu/homebridge-config-ui-x/pull/1062))
- **i18n:** Improvements to Portuguese language translations ([#1069](https://github.com/oznu/homebridge-config-ui-x/pull/1069))
- **i18n:** Improvements to Polish language translations ([#1072](https://github.com/oznu/homebridge-config-ui-x/pull/1072))
- **i18n:** Improvements to French language translations ([#1074](https://github.com/oznu/homebridge-config-ui-x/pull/1074))

### Bug Fixes

- **Accessory Control:** Irrigation systems now only show as running when they are running ([#1056](https://github.com/oznu/homebridge-config-ui-x/issues/1056))

### Homebridge v1.3.0 Features

These features will appear in once Homebridge v1.3.0 or later is installed (currently in beta):

- **Homebridge:** Added the ability to swap between the `ciao` and `bonjour-hap` mdns advertisers

## v4.38.0 (2021-02-06)

### Other Changes

- **i18n:** Improvements to Polish language translations ([#1047](https://github.com/oznu/homebridge-config-ui-x/pull/1047),[#1049](https://github.com/oznu/homebridge-config-ui-x/pull/1049),[#1058](https://github.com/oznu/homebridge-config-ui-x/pull/1058))
- **i18n:** Improvements to Spanish language translations ([#1055](https://github.com/oznu/homebridge-config-ui-x/pull/1047))
- **Homebridge:** The dashboard will now show when a newer beta release is available (only for users currently running a beta version of Homebridge)

### Bug Fixes

- Fixed an issue that would prevent the UI from rendering in some older browsers when it was accessed via an IP address

### Homebridge v1.3.0 Features

These features will appear in once Homebridge v1.3.0 or later is installed ([currently in beta](https://github.com/homebridge/homebridge/wiki/Homebridge-Beta-Testing)):

- **Plugins:** Added the ability to configure, manage, and restart [child bridges](https://github.com/homebridge/homebridge/wiki/Child-Bridges)
  - Child bridges allow you to run any plugin's platform or accessory as an isolated child bridge without having to manage multiple Homebridge instances
- **Dashboard:** Added a new [Child Bridge Status](https://github.com/homebridge/homebridge/wiki/Child-Bridges#hb-service-features) widget the dashboard for [`hb-service`](https://github.com/oznu/homebridge-config-ui-x/wiki/Homebridge-Service-Command) users that shows the current status of a child bridge (down, pending, ready) and allows you to restart an individual child bridge

## v4.37.0 (2021-01-30)

### Notable Changes

- **i18n:** Macedonian (mk) language added by [@dimovskidamjan](https://github.com/dimovskidamjan) ([#1011](https://github.com/oznu/homebridge-config-ui-x/pull/1011))
  - The Homebridge UI is now available in 24 different languages!
- **Plugins:** The following features have been added to assist plugin developers building [custom plugin user interfaces](https://github.com/homebridge/plugin-ui-utils):
  - Added an option to retrieve a list of cached accessories for the plugin using the `homebridge.getCachedAccessories` method

### Other Changes

- **i18n:** Improvements to Portuguese language translations ([#1014](https://github.com/oznu/homebridge-config-ui-x/pull/1014),[#1034](https://github.com/oznu/homebridge-config-ui-x/pull/1034),[#1038](https://github.com/oznu/homebridge-config-ui-x/pull/1038))
- **i18n:** Improvements to Polish language translations ([#1032](https://github.com/oznu/homebridge-config-ui-x/pull/1032),[#1036](https://github.com/oznu/homebridge-config-ui-x/pull/1036))
- **i18n:** Improvements to French language translations ([#1035](https://github.com/oznu/homebridge-config-ui-x/pull/1035),[#1037](https://github.com/oznu/homebridge-config-ui-x/pull/1037))
- **i18n:** Improvements to Catalan language translations ([#1042](https://github.com/oznu/homebridge-config-ui-x/pull/1042))
- **i18n:** Improvements to Spanish language translations ([#1039](https://github.com/oznu/homebridge-config-ui-x/pull/1039))
- **i18n:** Improvements to Turkish language translations ([#1041](https://github.com/oznu/homebridge-config-ui-x/pull/1041))
- **i18n:** Improvements to Traditional Chinese language translations ([#1045](https://github.com/oznu/homebridge-config-ui-x/pull/1045))

### Bug Fixes

- **Dashboard:** The battery accessory type is now correctly displayed in the Accessories widget ([#998](https://github.com/oznu/homebridge-config-ui-x/issues/998))

### Homebridge v1.3.0 Features

These features will appear in once Homebridge v1.3.0 or later is installed (currently in beta):

- **Homebridge:** Added the ability to swap between the `ciao` and `bonjour-hap` mdns advertisers
- **Plugins:** Added the ability to disable plugins without having to uninstall them or remove their config from the Homebridge `config.json` file ([#287](https://github.com/oznu/homebridge-config-ui-x/issues/287),[#790](https://github.com/oznu/homebridge-config-ui-x/issues/790),[#791](https://github.com/oznu/homebridge-config-ui-x/issues/791),[#864](https://github.com/oznu/homebridge-config-ui-x/issues/864),[#931](https://github.com/oznu/homebridge-config-ui-x/issues/931),[#990](https://github.com/oznu/homebridge-config-ui-x/issues/990),[#1029](https://github.com/oznu/homebridge-config-ui-x/issues/1029))

## v4.36.0 (2020-12-07)

### Notable Changes

- **Homebridge:** Users running Homebridge v1.2.x will now be prompted to update to [Homebridge v1.2.4](https://github.com/homebridge/homebridge/releases/tag/v1.2.4)

### Other Changes

- **i18n:** Improvements to Japanese language translations ([#980](https://github.com/oznu/homebridge-config-ui-x/pull/980))

### Bug Fixes

- **Auth:** Fix an issue that prevented the "Login" button from being enabled when autofilling credentials on iOS ([#993](https://github.com/oznu/homebridge-config-ui-x/pull/993))

## v4.35.0 (2020-11-30)

### Notable Changes

- **i18n:** Korean (ko) language added by [@thankee](https://github.com/thankee) ([#976](https://github.com/oznu/homebridge-config-ui-x/pull/976))
  - The Homebridge UI is now available in 23 different languages!

### Other Changes

- **i18n:** Improvements to Japanese language translations ([#978](https://github.com/oznu/homebridge-config-ui-x/pull/978))

### Bug Fixes

- **Plugins:** [Custom plugin user interfaces](https://github.com/homebridge/plugin-ui-utils) now work correctly in older browsers that do not support the `EventTarget` constructor
- **Plugins:** Ensure `@eaDir` folders are removed from the `/homebridge/node_modules` folder when running with Docker on Synology DSM ([#970](https://github.com/oznu/homebridge-config-ui-x/issues/970))
- **Plugins:** Attempt to automatically clear the npm cache if a UI update fails ([#923](https://github.com/oznu/homebridge-config-ui-x/issues/923))
- **System:** Lockdown the systeminformation dependency version ([#969](https://github.com/oznu/homebridge-config-ui-x/issues/969))

## v4.34.0 (2020-11-20)

### Notable Changes

- **Plugins:** (BETA) Plugin developers building [custom plugin user interfaces](https://github.com/homebridge/plugin-ui-utils) can now create arbitrary standalone forms using a schema - [see docs](https://github.com/homebridge/plugin-ui-utils#homebridgecreateform)

### Other Changes

- **i18n:** Improvements to Simplified Chinese language translations ([#952](https://github.com/oznu/homebridge-config-ui-x/pull/952))
- **i18n:** Improvements to Catalan language translations ([#953](https://github.com/oznu/homebridge-config-ui-x/pull/953))
- **i18n:** Improvements to French language translations ([#955](https://github.com/oznu/homebridge-config-ui-x/pull/955))
- **i18n:** Improvements to Italian language translations ([#957](https://github.com/oznu/homebridge-config-ui-x/pull/957))
- **i18n:** Improvements to Polish language translations ([#962](https://github.com/oznu/homebridge-config-ui-x/pull/962))

### Bug Fixes

- **Backup/Restore:** Ensure the UI is restarted along with the bridge after restoring a backup regardless of how the user triggers a restart ([#963](https://github.com/oznu/homebridge-config-ui-x/pull/963))

## v4.33.0 (2020-11-15)

### Notable Changes

- **Accessory Control:** [@Feilner](https://github.com/Feilner) added support for **Door** and **Window** accessory control in the UI ([#945](https://github.com/oznu/homebridge-config-ui-x/pull/945))
- **Accessory Control:** [@Feilner](https://github.com/Feilner) added accessory icons for Stateless Programmable Switches ([#951](https://github.com/oznu/homebridge-config-ui-x/pull/951))
- **Plugins:** (BETA) The following features have been added to assist plugin developers building [custom plugin user interfaces](https://github.com/homebridge/plugin-ui-utils):
  - Added an option to toggle the display of the schema-generated config form below the plugin's custom user interface - [see docs](https://github.com/homebridge/plugin-ui-utils#homebridgeshowschemaform)
  - Added the ability to load the plugin's custom ui from a local development server (such as the Angular/Vue/Webpack dev servers) - [see docs](https://github.com/homebridge/plugin-ui-utils/blob/master/DEVELOPMENT.md)
  - Added the ability to customise the location of the plugin's custom ui assets using the `customUiPath` property in the `config.schema.json`

### Other Changes

- **i18n:** Improvements to Simplified Chinese language translations ([#942](https://github.com/oznu/homebridge-config-ui-x/pull/942))
- **i18n:** Improvements to German language translations ([#946](https://github.com/oznu/homebridge-config-ui-x/pull/946))
- **i18n:** Improvements to Spanish language translations ([#950](https://github.com/oznu/homebridge-config-ui-x/pull/950))
- **API**: Added REST API endpoints to look up and update the config for a single plugin, see the [Swagger API documentation](https://github.com/oznu/homebridge-config-ui-x/wiki/API-Reference) for details
- **System**: Display a warning in the UI when the client (browser) is running a newer version than the server - this can happen if the service is not restarted after updating the Homebridge UI

## v4.32.0 (2020-11-06)

### Notable Changes

- **Plugins:** (BETA) Added the ability for plugin developers to create fully custom configuration user interfaces for their plugins
  - This is an optional feature developers can use if they need more advanced functionality than the current config.schema.json generated form provides
  - Developers can use standard HTML / CSS and JavaScript (or even a front end framework like Vue, Angular or React) to build their user interfaces
  - Developers can also create a server-side script which accepts requests from their plugin user interface
  - See [the documentation](https://github.com/homebridge/plugin-ui-utils#readme) for further information
- **Homebridge:** Added the ability to select which interfaces Homebridge should advertise and listen on (this feature will appear in _Homebridge Settings_ when the upcoming release of Homebridge v1.3.0 is installed)

### Bug Fixes

- **Themes:** When using dark mode, `readonly` inputs in a Plugin's Settings GUI are now distinguishable from editable inputs

### Other Changes

- **Backup/Restore:** Added the [`scheduledBackupDisable`](https://github.com/oznu/homebridge-config-ui-x/wiki/Config-Options#scheduledbackupdisable) option to allow users to disable the automated daily instance backups ([#938](https://github.com/oznu/homebridge-config-ui-x/issues/938))
- **i18n:** Improvements to Catalan language translations ([#919](https://github.com/oznu/homebridge-config-ui-x/pull/919))
- **i18n:** Improvements to Simplified Chinese language translations ([#927](https://github.com/oznu/homebridge-config-ui-x/pull/927),[#936](https://github.com/oznu/homebridge-config-ui-x/pull/936))
- **i18n:** Improvements to Italian language translations ([#928](https://github.com/oznu/homebridge-config-ui-x/pull/928))
- **i18n:** Improvements to Polish language translations ([#929](https://github.com/oznu/homebridge-config-ui-x/pull/929),[#935](https://github.com/oznu/homebridge-config-ui-x/pull/935))
- **i18n:** Improvements to French language translations ([#937](https://github.com/oznu/homebridge-config-ui-x/pull/937))
- **i18n:** Improvements to Spanish language translations ([#939](https://github.com/oznu/homebridge-config-ui-x/pull/939))

## v4.31.0 (2020-10-28)

### Notable Changes

- **Backup/Restore:** Full instance backups are now automatically made daily (01:15) ([#660](https://github.com/oznu/homebridge-config-ui-x/issues/660))
  - Backup archives will be kept for 7 days before being removed
  - Backup archives will be stored in your Homebridge config folder (`./backups/instance-backups`)
  - Users can customise the directory that backups are saved to by setting the [`scheduledBackupPath`](https://github.com/oznu/homebridge-config-ui-x/wiki/Config-Options#scheduledbackuppath) option - this allows you to have the automated backups archives saved to a network share or backup drive
  - Users can download these scheduled backups by opening the existing [Backup / Restore](https://github.com/homebridge/homebridge/wiki/Backup-and-Restore) tool
  - Added [REST API endpoints](https://github.com/oznu/homebridge-config-ui-x/wiki/API-Reference) for getting the list of automated backups, and downloading an existing backup archive
  - See the [Homebridge Backup and Restore](https://github.com/homebridge/homebridge/wiki/Backup-and-Restore) wiki article for further information about instance backups
- **hb-service:** Added full support for Enterprise / Red Hat / CentOS / Fedora Linux distributions - [wiki guide here](https://github.com/homebridge/homebridge/wiki/Install-Homebridge-on-Red-Hat%2C-CentOS-or-Fedora-Linux)

### Other Changes

- **Config Editor:** When loading a previous version of the config.json, a diff will be shown to highlight the changes from the current config and the one that will be restored ([#910](https://github.com/oznu/homebridge-config-ui-x/issues/910))
- **Config Editor:** Previous versions of the config.json file more than 60 days old will be periodically be deleted to remove the need for manual maintenance ([#732](https://github.com/oznu/homebridge-config-ui-x/issues/732))
- **User Accounts:** You can now change the login username of existing user accounts
- **i18n:** Improvements to French language translations ([#916](https://github.com/oznu/homebridge-config-ui-x/pull/916))
- **i18n:** Improvements to Spanish language translations ([#917](https://github.com/oznu/homebridge-config-ui-x/pull/917))
- **i18n:** Improvements to Polish language translations ([#918](https://github.com/oznu/homebridge-config-ui-x/pull/918))

## v4.30.0 (2020-10-21)

### Notable Changes

- **i18n:** Catalan (ca) language added by [@bwp91](https://github.com/bwp91) ([#892](https://github.com/oznu/homebridge-config-ui-x/pull/892))
  - The Homebridge UI is now available in 22 different languages!
- **Themes:** Added 11 more dark mode theme options with various colour accents ([#883](https://github.com/oznu/homebridge-config-ui-x/pull/883))

### Bug Fixes

- **System:** Initial support for Node.js v15 and npm v7, however please stay on the current LTS version of Node.js (currently v12.19.0) ([#904](https://github.com/oznu/homebridge-config-ui-x/issues/904))
- **Config Editor:** Fixed a bug that prevented the purging of config.json backups ([#898](https://github.com/oznu/homebridge-config-ui-x/issues/898))
- **Ring Plugin:** Fixed an issue that prevented two-factor authentication codes with leading zeros from being accepted when linking a Ring Account ([#dgreif/ring#471](https://github.com/dgreif/ring/issues/471))

### Other Changes

- **Config Editor:** Updated the config editor hover help text to let users know it's possible to define an interface or an IP for the mdns interface ([#899](https://github.com/oznu/homebridge-config-ui-x/pull/899))
- **i18n:** Improvements to Slovenian language translations ([#889](https://github.com/oznu/homebridge-config-ui-x/pull/889))
- **i18n:** Improvements to Simplified Chinese language translations ([#890](https://github.com/oznu/homebridge-config-ui-x/pull/890))
- **i18n:** Improvements to Spanish language translations ([#891](https://github.com/oznu/homebridge-config-ui-x/pull/891),[#900](https://github.com/oznu/homebridge-config-ui-x/pull/900))
- **i18n:** Improvements to French language translations ([#893](https://github.com/oznu/homebridge-config-ui-x/pull/893))
- **i18n:** Improvements to Italian language translations ([#894](https://github.com/oznu/homebridge-config-ui-x/pull/894))
- **i18n:** Improvements to German language translations ([#895](https://github.com/oznu/homebridge-config-ui-x/pull/895))
- **i18n:** Improvements to Japanese language translations ([#897](https://github.com/oznu/homebridge-config-ui-x/pull/897))

## v4.29.0 (2020-10-13)

### Notable Changes

- **Plugins:** Added the ability to roll back to a previous version of a plugin, or install the beta/test version of a plugin
- **Homebridge:** Added the ability to roll back to a previous version of Homebridge, or install the latest beta version of Homebridge ([#877](https://github.com/oznu/homebridge-config-ui-x/issues/877))
  - Click the Homebridge version on the status dashboard to access this feature
- **Config Editor:** Automatic backups of the `config.json` file are now saved to `./backups/config-backups/` to reduce clutter in the Homebridge storage folder ([#732](https://github.com/oznu/homebridge-config-ui-x/pull/732))
  - Existing config backup files will be moved on next restart
- **Restart:** Made it more obvious which button to click when you need to restart Homebridge
- **Restart:** The restart page now shows separate statues for the UI and Homebridge
- **Restart:** Users running with [`hb-service`](https://github.com/oznu/homebridge-config-ui-x/wiki/Homebridge-Service-Command) will now be prompted to view the Homebridge logs if the Homebridge service is taking a long time to come back online after a restart
- **i18n:** Brazilian Portuguese (pt-BR) language added by [@zearthur99](https://github.com/zearthur99) ([#880](https://github.com/oznu/homebridge-config-ui-x/pull/880))
  - The Homebridge UI is now available in 21 different languages!

### Other Changes

- **Plugins:** Minor cosmetic improvements to the plugins settings GUI
- **i18n:** Improvements to French language translations ([#881](https://github.com/oznu/homebridge-config-ui-x/pull/881),[#882](https://github.com/oznu/homebridge-config-ui-x/pull/882))
- **i18n:** Improvements to Polish language translations ([#884](https://github.com/oznu/homebridge-config-ui-x/pull/884),[#886](https://github.com/oznu/homebridge-config-ui-x/pull/886))

## v4.28.1 (2020-10-08)

### Notable Changes

- **Plugins:** The plugin-specific JSON config editor will now automatically correct invalid JSON in more scenarios

### Other Changes

- **Auth:** Some changes to the "No Authentication Required" mode ([#865](https://github.com/oznu/homebridge-config-ui-x/issues/865))
- **i18n:** Improvements to German language translations ([#845](https://github.com/oznu/homebridge-config-ui-x/pull/845))
- **i18n:** Improvements to Spanish language translations ([#867](https://github.com/oznu/homebridge-config-ui-x/pull/867))
- **i18n:** Improvements to Traditional Chinese language translations ([#868](https://github.com/oznu/homebridge-config-ui-x/pull/868))
- **i18n:** Improvements to Polish language translations ([#874](https://github.com/oznu/homebridge-config-ui-x/pull/874))
- **i18n:** Improvements to Italian language translations ([#876](https://github.com/oznu/homebridge-config-ui-x/pull/876))
- **i18n:** Improvements to Simplified Chinese language translations ([#878](https://github.com/oznu/homebridge-config-ui-x/pull/878))

## v4.28.0 (2020-10-01)

### Notable Changes

- **Plugins:** The _Settings_ action button will now appear on all plugins, even if they don't implement the [Plugin Settings GUI](https://developers.homebridge.io/#/config-schema)
  - For most plugins that don't implement the [Plugin Settings GUI](https://developers.homebridge.io/#/config-schema), the user will now be shown a config editor where they can manage the config just for that plugin
- **Plugins:** Dramatically increased the number of plugins which the Homebridge UI can offer to automatically remove the config for when uninstalling the plugin

### Other Changes

- **API**: Added REST API endpoints to look up the plugin type and plugin alias that are needed to configure the plugin, see the [Swagger API documentation](https://github.com/oznu/homebridge-config-ui-x/wiki/API-Reference) for details

## v4.27.2 (2020-09-25)

### Notable Changes

- **Backup/Restore**: When restoring a backup, the original plugin version will be preserved

### Other Changes

- **i18n:** Improvements to Spanish language translations ([#837](https://github.com/oznu/homebridge-config-ui-x/pull/837))
- **i18n:** Improvements to German language translations ([#834](https://github.com/oznu/homebridge-config-ui-x/pull/834))
- **i18n:** Improvements to Swedish language translations ([#850](https://github.com/oznu/homebridge-config-ui-x/pull/850))
- **API**: Added REST API endpoints to look up a single plugin from NPM, see the [Swagger API documentation](https://github.com/oznu/homebridge-config-ui-x/wiki/API-Reference) for details

### Bug Fixes

- **hb-service:** The Homebridge version is now reflected in the HB Supervisor logs after an update ([#848](https://github.com/oznu/homebridge-config-ui-x/issues/848))
- **User Management:** Fixed a typo in the toast error message when loading users ([#859](https://github.com/oznu/homebridge-config-ui-x/pull/859))
- **Plugins:** Resolved an issue discovering the `npm` path on certain Windows installations ([#851](https://github.com/oznu/homebridge-config-ui-x/pull/851))

## v4.27.1 (2020-09-01)

### Other Changes

- **i18n:** Improvements to Dutch language translations ([#827](https://github.com/oznu/homebridge-config-ui-x/pull/827))
- **i18n:** Improvements to French language translations ([#828](https://github.com/oznu/homebridge-config-ui-x/pull/828))
- **i18n:** Improvements to English language translations ([#829](https://github.com/oznu/homebridge-config-ui-x/pull/829))

### Bug Fixes

- **Plugins:** Settings GUI: Fixed a bug that caused the cursor to go to the end of the text input field when editing
- **Plugins:** Fixed a bug that resulted in the verified plugins list being updated more frequently than it should have been

## v4.27.0 (2020-08-25)

### Other Changes

- **Plugins:** Partnered with [`homebridge-nest-cam`](https://github.com/Brandawg93/homebridge-nest-cam) to integrate the "issue token" retrieval process into the UI (may require plugin update)
- **API:** Added REST API endpoints to list and control Homebridge accessories, see the [Swagger API documentation](https://github.com/oznu/homebridge-config-ui-x/wiki/API-Reference) for details
- **i18n:** Improvements to Italian language translations ([#822](https://github.com/oznu/homebridge-config-ui-x/pull/822),[#825](https://github.com/oznu/homebridge-config-ui-x/pull/825))
- **i18n:** Improvements to Simplified Chinese language translations ([#823](https://github.com/oznu/homebridge-config-ui-x/pull/822))
- **i18n:** Improvements to Polish language translations ([#824](https://github.com/oznu/homebridge-config-ui-x/pull/824))

### Bug Fixes

- **Plugins:** Plugins are now properly sorted in Firefox ([#762](https://github.com/oznu/homebridge-config-ui-x/issues/762))

## v4.26.0 (2020-08-19)

### Bug Fixes

- **Plugins:** Fix an issue rendering the title of an array in a plugin's config.schema.json ([#777](https://github.com/oznu/homebridge-config-ui-x/issues/777))

### Other Changes

- **hb-service:** Further improvements towards ensuring the UI is always accessible
- **Dashboard:** CPU temperature unit of measure can now optionally be set to differ from the system default ([#783](https://github.com/oznu/homebridge-config-ui-x/issues/783))
- Updated npm dependencies
- **Auth:** Improve two-factor authentication autocomplete ([#819](https://github.com/oznu/homebridge-config-ui-x/issues/819))

## v4.25.2 (2020-08-14)

### Bug Fixes

- Fix a bug that caused the UI not to load when it's debug mode was enabled ([#811](https://github.com/oznu/homebridge-config-ui-x/issues/811))

### Other Changes

- **i18n:** Improvements to Indonesian language translations ([#810](https://github.com/oznu/homebridge-config-ui-x/pull/810))

## v4.25.1 (2020-08-10)

### Node.js Version

- Dropped support for Node.js < 10.17.0
- Node.js versions 13.0.0 through 13.6.0 are not supported

### Notable Changes

- **Plugins:** Added the ability for developers of [verified](https://github.com/homebridge/homebridge/wiki/Verified-Plugins) plugins to [display ways users can support them](https://github.com/oznu/homebridge-config-ui-x/wiki/Developers:-Donation-Links) if they wish
- **hb-service:** Additional log management features for users running Homebridge with [`hb-service`](https://github.com/oznu/homebridge-config-ui-x/wiki/Homebridge-Service-Command) only:
  - Download the full Homebridge log file from the Log Viewer tab ([#795](https://github.com/oznu/homebridge-config-ui-x/issues/795))
  - Truncate/empty the Homebridge log file from the Log Viewer tab

### Other Changes

- **i18n:** Improvements to Italian language translations ([#716](https://github.com/oznu/homebridge-config-ui-x/pull/797),[#801](https://github.com/oznu/homebridge-config-ui-x/pull/801),[#803](https://github.com/oznu/homebridge-config-ui-x/pull/803))
- **API:** [Swagger API documentation](https://github.com/oznu/homebridge-config-ui-x/wiki/API-Reference) is now complete ([#776](https://github.com/oznu/homebridge-config-ui-x/issues/776))
- Updated npm dependencies

## v4.24.0 (2020-07-22)

### Notable Changes

- **i18n:** Bahasa Indonesia translation added by [@dwaan](https://github.com/dwaan) ([#760](https://github.com/oznu/homebridge-config-ui-x/pull/760))

### Bug Fixes

- **Accessory Control:** Fixed an issue with HeaterCooler control ([#772](https://github.com/oznu/homebridge-config-ui-x/issues/772))

## v4.23.2 (2020-06-29)

### Bug Fixes

- **Log Viewer:** Fixed an issue that prevented scrolling back in Safari ([#755](https://github.com/oznu/homebridge-config-ui-x/issues/755))
- **Dashboard:** Layout is locked by default on iPad Pro ([#756](https://github.com/oznu/homebridge-config-ui-x/issues/756))

## v4.23.1 (2020-06-26)

### Notable Changes

- **Auth:** Two-Factor Authentication codes are now only valid for a single login only
- **Auth:** Two-Factor Authentication codes are now valid for a window of +1

### Other Changes

- **System:** The [`hb-service update-node`](https://github.com/oznu/homebridge-config-ui-x/wiki/Homebridge-Service-Command#update-nodejs) command now explains why it cannot run on _Alpine Linux_, rather than showing a generic message that the platform is not supported ([#745](https://github.com/oznu/homebridge-config-ui-x/issues/745))
- Updated npm dependencies

## v4.23.0 (2020-06-18)

### Bug Fixes

- **Accessory Control:** Fahrenheit temperature display units are now rounded to one decimal place ([#741](https://github.com/oznu/homebridge-config-ui-x/issues/741))

### Other Changes

- **System:** (BETA) Added a command to `hb-service` to allow users to easily update their systems Node.js version to the latest LTS version
  - The command will work out where you currently have Node.js installed, and how you installed it, so you don't end up with multiple versions of Node.js installed in different places
  - The command can be used by all Homebridge users, not just those running Homebridge under `hb-service`
  - Supports macOS (excluding brew / other non-standard installs) and most Linux distributions (binary or from [NodeSource repos](https://github.com/nodesource/distributions))
  - Will not change your system unless it knows how to update safely
  - Update to latest LTS: `sudo hb-service update-node`
  - Install specific version: `sudo hb-service update-node 10.17.0`

## v4.22.0 (2020-06-09)

### Notable Changes

- **Accessory Control:** Added support for [Heater Cooler](https://developers.homebridge.io/#/service/HeaterCooler) accessory type
- **Accessory Control:** Current temperature is now displayed with one decimal point ([#376](https://github.com/oznu/homebridge-config-ui-x/issues/376))

### Other Changes

- **Plugins:** Improvements to the [homebridge-ring](https://www.npmjs.com/package/homebridge-ring) plugin authorisation UI ([#734](https://github.com/oznu/homebridge-config-ui-x/pull/734))
- Updated npm dependencies
- **hb-service:** Improvements to the log viewer and log rotation management ([#731](https://github.com/oznu/homebridge-config-ui-x/pull/731))
- **i18n:** Improvements to Portuguese language translations ([#716](https://github.com/oznu/homebridge-config-ui-x/pull/716))
- **i18n:** Improvements to Russian language translations ([#721](https://github.com/oznu/homebridge-config-ui-x/pull/721), [#724](https://github.com/oznu/homebridge-config-ui-x/pull/724))
- **i18n:** Improvements to German language translations ([#730](https://github.com/oznu/homebridge-config-ui-x/pull/730))
- **Login:** Login wallpaper now properly covers larger screens ([#723](https://github.com/oznu/homebridge-config-ui-x/pull/723))

## v4.21.0 (2020-05-27)

### Notable Changes

- **API:** Added Swagger API Documentation; you can access this via `/swagger` (this is the same API already in use by the web client)
- **Auth:** Added the ability to secure your Homebridge UI user account with **Two-Factor Authentication**, drop-down menu -> _User Accounts_ -> _Setup 2FA_
- **Login:** Custom wallpaper can now be added by added a `ui-wallpaper.jpg` file in your Homebridge storage directory (and leaving the `loginWallpaper` config option blank) ([#697](https://github.com/oznu/homebridge-config-ui-x/issues/690))
- **Login:** Custom wallpaper changes will now break the browser cache ([#700](https://github.com/oznu/homebridge-config-ui-x/issues/700))
- **i18n:** Portuguese language translation added by [@SamuelMagano](https://github.com/SamuelMagano) ([#698](https://github.com/oznu/homebridge-config-ui-x/pull/698), [#708](https://github.com/oznu/homebridge-config-ui-x/pull/708))

### Other Changes

- **i18n:** Improvements to Polish language translation ([#695](https://github.com/oznu/homebridge-config-ui-x/pull/695), [#705](https://github.com/oznu/homebridge-config-ui-x/pull/705), [#707](https://github.com/oznu/homebridge-config-ui-x/pull/707))
- **i18n:** Improvements to Simplified Chinese language translations ([#696](https://github.com/oznu/homebridge-config-ui-x/pull/696))
- **i18n:** Improvements to French language translations ([#699](https://github.com/oznu/homebridge-config-ui-x/pull/699), [#711](https://github.com/oznu/homebridge-config-ui-x/pull/711))
- **i18n:** Improvements to German language translations ([#704](https://github.com/oznu/homebridge-config-ui-x/pull/704))
- **i18n:** Improvements to Traditional Chinese language translations ([#713](https://github.com/oznu/homebridge-config-ui-x/pull/713))

### Bug Fixes

- **Plugins:** Fixed a bug that caused the UI to fail to check if a plugin's `package.json` file exists correctly before attempting to open it

## v4.20.0 (2020-05-21)

### Notable Changes

- **Server:** Added the ability to unpair selected bridges / cameras / TVs without needed to reset the main Homebridge instance, this feature is available from the drop-down menu -> _Homebridge Settings_
- **hb-service:** Users can now remove individual accessories from the accessory cache, drop-down menu -> _Homebridge Settings_ -> _Remove Single Cached Accessory_ ([#202](https://github.com/oznu/homebridge-config-ui-x/issues/202))
- **i18n:** Slovenian language translation added by [@mitchoklemen](https://github.com/mitchoklemen) ([#694](https://github.com/oznu/homebridge-config-ui-x/pull/694))

### Other Changes

- **i18n:** Improvements to English language translation ([#689](https://github.com/oznu/homebridge-config-ui-x/pull/689))
- **i18n:** Improvements to Czech language translation ([#691](https://github.com/oznu/homebridge-config-ui-x/pull/691))
- **i18n:** Improvements to Polish language translation ([#693](https://github.com/oznu/homebridge-config-ui-x/pull/693))

### Bug Fixes

- **hb-service:** Fix a bug that caused strange behaviour on boot for users running macOS with home folders mounted on a remote network share ([#680](https://github.com/oznu/homebridge-config-ui-x/issues/680))
- **Accessory Control:** Fixed an issue where the accessory name would sometimes not be displayed correctly ([#690](https://github.com/oznu/homebridge-config-ui-x/issues/690))

## v4.19.0 (2020-05-14)

### Notable Changes

- **Plugins:** Plugin "update available" status is now cached for 5 minutes to reduce the number of outbound calls to the npm registry and decrease load times for the plugins tab for those with slower internet connections
- **Plugins:** If the initial attempt to load the "Verified Plugins" list fails, the UI will now try again after 60 seconds
- **Plugins:** Added the ability for developers to customise the "Add Item" button label in the settings ui ([#668](https://github.com/oznu/homebridge-config-ui-x/issues/668))
- **Plugins:** Added a "clear query" button to the right of the search box ([#674](https://github.com/oznu/homebridge-config-ui-x/issues/674))
- **Plugins:** Users of `homebridge-hue` can now download the debug dump file from the UI ([#676](https://github.com/oznu/homebridge-config-ui-x/issues/676))
- **Backup/Restore:** Added the ability to restore a `.hbfx` backup file

### Other Changes

- **i18n:** Improvements to Simplified Chinese language translations ([#672](https://github.com/oznu/homebridge-config-ui-x/pull/672),[#684](https://github.com/oznu/homebridge-config-ui-x/pull/684))
- **i18n:** Improvements to Italian language translations ([#678](https://github.com/oznu/homebridge-config-ui-x/pull/678))

## v4.18.0 (2020-05-07)

### Other Changes

- **Plugins:** Developers can now interpolate the current hostname into their header and footer markdown ([#661](https://github.com/oznu/homebridge-config-ui-x/pull/661))
- **Plugins:** Fixed an issue with select boxes in the plugin settings GUI ([#665](https://github.com/oznu/homebridge-config-ui-x/pull/665))
- **i18n:** Improvements to Polish language translations ([#656](https://github.com/oznu/homebridge-config-ui-x/pull/656))
- **i18n:** Improvements to Traditional Chinese language translations ([#659](https://github.com/oznu/homebridge-config-ui-x/pull/659))
- **i18n:** Improvements to German language translations ([#662](https://github.com/oznu/homebridge-config-ui-x/pull/662))
- Updated npm dependencies

### Bug Fixes

- **Plugins:** Fixed a bug that prevented the plugins from loading when there was a bad file in the global node_modules directory ([#657](https://github.com/oznu/homebridge-config-ui-x/issues/657))

## v4.17.1 (2020-04-29)

### Notable Changes

- **hb-service:** Add support for configuring the new _Keep Orphans_ flag, `-K` ([#642](https://github.com/oznu/homebridge-config-ui-x/pull/642))

### Other Changes

- **i18n:** Improvements to Traditional Chinese language translations ([#630](https://github.com/oznu/homebridge-config-ui-x/pull/630))
- **i18n:** Improvements to Spanish language translations ([#635](https://github.com/oznu/homebridge-config-ui-x/pull/635))
- **Docker:** Fixed an issue that prevented plugins from being installed/updated when using the Debian/Ubuntu versions of the [oznu/homebridge](https://github.com/oznu/docker-homebridge) Docker image

### Bug Fixes

- **Homebridge Updates:** If Homebridge fails to update the error logs will now be displayed on the screen
- **Accessory Control:** The accessory layout will now be unlocked when adding a new room ([#643](https://github.com/oznu/homebridge-config-ui-x/issues/643))

## v4.16.0 (2020-04-21)

### Notable Changes

- **Accessory Control:** Added support for Valves and Irrigation Systems ([#47](https://github.com/oznu/homebridge-config-ui-x/issues/47#issuecomment-614660136))
- **Accessory Control:** Added support for Fan V2 ([#47](https://github.com/oznu/homebridge-config-ui-x/issues/47))
- **Accessory Control:** Added support for Air Purifiers ([#47](https://github.com/oznu/homebridge-config-ui-x/issues/47))
- **Accessory Control:** [@NicoFR75](https://github.com/NicoFR75) added support for Light Sensors ([#623](https://github.com/oznu/homebridge-config-ui-x/pull/623))

### Other Changes

- **i18n:** Improvements to German language translations ([#613](https://github.com/oznu/homebridge-config-ui-x/pull/613), [#614](https://github.com/oznu/homebridge-config-ui-x/pull/614))
- **i18n:** Improvements to Polish language translations ([#615](https://github.com/oznu/homebridge-config-ui-x/pull/615), [#620](https://github.com/oznu/homebridge-config-ui-x/pull/620))
- **i18n:** Improvements to Russian language translations ([#617](https://github.com/oznu/homebridge-config-ui-x/pull/617))
- Updated npm dependencies

### Bug Fixes

- **Accessory Control:** Added support for HAP short-form UUIDs ([#624](https://github.com/oznu/homebridge-config-ui-x/pull/624))

## v4.15.0 (2020-04-14)

### Notable Changes

- **Plugins:** A warning message will now be show when updating a plugin that requires a newer version of Node.js than the user currently has installed
- **Homebridge:** The next release of Homebridge will require Node.js v10.17.0 or later, the UI will prevent Homebridge from updating if the user's Node.js version is lower than this

### Other Changes

- **Accessory Control:** Accessories from other Homebridge instances will no longer be displayed unless the other instance has the same PIN set
- **i18n:** Improvements to Polish language translations ([#608](https://github.com/oznu/homebridge-config-ui-x/pull/608))
- **i18n:** Improvements to Russian language translations ([#609](https://github.com/oznu/homebridge-config-ui-x/pull/609))
- Updated npm dependencies

## v4.14.0 (2020-04-08)

### Notable Changes

- **Config Editor:** The config editor will now automatically correct some common JSON syntax errors on save such as removing trailing commas at the end of arrays and objects, removing comments, ensuring keys are quoted, and ensuring strings are quoted with double quotes instead of single quotes

### Other Changes

- **Linux:** Users are now prompted for confirmation before shutting down or restarting the host server
- **hb-service:** Linux only: systemd will now really ensure the network is online before starting Homebridge ([#605](https://github.com/oznu/homebridge-config-ui-x/pull/605))
- **i18n:** Improvements to German language translations ([#599](https://github.com/oznu/homebridge-config-ui-x/pull/599))
- Updated npm dependencies

### Bug Fixes

- **Plugins:** Fixed a bug that caused the plugin page not to load if the DNS lookup took a long time to timeout ([#598](https://github.com/oznu/homebridge-config-ui-x/issues/598))

## v4.13.3 (2020-03-31)

### Other Changes

- **Plugins:** The service will no longer attempt to check if updates are available for plugins that have `"private": true` set in their `package.json` file
- Updated npm dependencies

### Bug Fixes

- **hb-service:** Fixed a bug in the macOS installer that resulted in the wrong storage path being set in some circumstances ([homebridge#2464](https://github.com/homebridge/homebridge/issues/2464))

## v4.13.2 (2020-03-25)

### Other Changes

- Updated npm dependencies

### Bug Fixes

- **System:** When updating Homebridge, the release notes will now be shown prior to the update occurring
- **hb-service:** improved discovery of Homebridge install path

## v4.13.0 (2020-03-18)

### Notable Changes

- **Plugins:** Added support for scoped npm modules as Homebridge plugins, this means you can install plugins from npm such as `@username/homebridge-plugin`. Requires Homebridge update ([homebridge#2447](https://github.com/homebridge/homebridge/pull/2447))

### Other Changes

- **i18n:** The display of dates (in the Clock widget for example) are now localised ([#528](https://github.com/oznu/homebridge-config-ui-x/issues/528))
- **Accessory Control:** If controlling an accessory fails, the error message is now shown in the UI as a toast notification
- **hb-service:** Linux only: Updated the generated systemd unit file, `homebridge.service`, to allow the UI to listen on ports below 1024 (requires service re-installation for existing [`hb-service`](https://github.com/oznu/homebridge-config-ui-x/wiki/Homebridge-Service-Command) users) ([#584](https://github.com/oznu/homebridge-config-ui-x/pull/584))
- **i18n:** Improvements to Traditional Chinese language translations ([#585](https://github.com/oznu/homebridge-config-ui-x/pull/585))
- **i18n:** Improvements to Dutch language translations ([#588](https://github.com/oznu/homebridge-config-ui-x/pull/588))
- Updated the loading spinner to match the set theme
- Updated npm dependencies
- Update UI to use Angular 9

### Bug Fixes

- **Accessory Control:** Address an issue that may have caused the UI to crash when Homebridge becomes unavailable ([#543](https://github.com/oznu/homebridge-config-ui-x/issues/543), [#583](https://github.com/oznu/homebridge-config-ui-x/issues/583))

## v4.12.0 (2020-03-05)

### Notable Changes

- **hb-service:** Added the ability to toggle Homebridge insecure mode (`-I`) from the UI when running under [`hb-service`](https://github.com/oznu/homebridge-config-ui-x/wiki/Homebridge-Service-Command)
- **Accessory Control:** Added support for Security System accessory types ([#47](https://github.com/oznu/homebridge-config-ui-x/issues/47#issuecomment-594452362))
- **Accessory Control:** Added support for Leak Sensor accessory types ([#47](https://github.com/oznu/homebridge-config-ui-x/issues/47#issuecomment-595138847))
- **Dashboard:** Added a configurable option to each widget to determine if it should be shown in the mobile/compact view ([#560](https://github.com/oznu/homebridge-config-ui-x/issues/560))
- **Dashboard:** [@Staubgeborener](https://github.com/Staubgeborener) added an option to the Homebridge status widget to let users decide if the Homebridge port should be shown or not ([#572](https://github.com/oznu/homebridge-config-ui-x/pull/572))

### Other Changes

- **Accessory Control:** Updated the icons for Motion, Occupancy and Contact sensors ([#47](https://github.com/oznu/homebridge-config-ui-x/issues/47#issuecomment-595138847))
- **Docker:** Added various changes to facilitate the [oznu/homebridge](https://github.com/oznu/docker-homebridge) Docker image using [`hb-service`](https://github.com/oznu/homebridge-config-ui-x/wiki/Homebridge-Service-Command) (docker image update required)
- **Backup/Restore:** If an error is encountered during a backup request (for example, a permission error), the error will now be logged to assist users in resolving the issue
- **Dashboard:** Allow the use of the previously removed `temp` option to read the CPU temperature from a file ([#470](https://github.com/oznu/homebridge-config-ui-x/issues/470))
- **i18n:** Added the ability to manually set the UI language ([#398](https://github.com/oznu/homebridge-config-ui-x/issues/398))
- **i18n:** Improvements to Polish language translations ([#568](https://github.com/oznu/homebridge-config-ui-x/pull/568), [#575](https://github.com/oznu/homebridge-config-ui-x/pull/575), [#576](https://github.com/oznu/homebridge-config-ui-x/pull/576))
- **i18n:** Improvements to German language translations ([#571](https://github.com/oznu/homebridge-config-ui-x/pull/571), [#578](https://github.com/oznu/homebridge-config-ui-x/pull/578))
- **i18n:** Improvements to Russian language translations ([#573](https://github.com/oznu/homebridge-config-ui-x/pull/573), [#577](https://github.com/oznu/homebridge-config-ui-x/pull/577))
- Updated npm dependencies

## v4.11.0 (2020-02-27)

### Backup / Restore Feature

This release comes with a new feature that allows users to back up and restore their entire Homebridge instance.

The backup and restore process works in such a way that users should be able to use the feature roll back to a previous state, or transfer their current Homebridge setup to a new server without the need to re-pair with HomeKit.

Highlights:

- Full backup of your Homebridge storage, persist and accessories folders
- Migrate your Homebridge instance to a new platform or server with ease
- Rollback your existing instance in seconds (if you made a full backup first)
- The backup is a standard .tar.gz archive (this means manual restores or extracting a single file is possible)
- Works on all platforms that are supported by Homebridge Config UI X including Docker, macOS, Windows 10, Linux and Raspbian
- The restore process will install any missing plugins (provided they are published to npm)

### Notable Changes

- **hb-service:** When running under Homebridge using the [`hb-service`](https://github.com/oznu/homebridge-config-ui-x/wiki/Homebridge-Service-Command) process supervisor, the following changes have been made to the _Restart_ action from the UI:
  - If no changes have been made to the Homebridge Config UI X, or the `bridge` sections in the `config.json`, just the Homebridge process will be restarted
  - If changes have been made to either of those sections, both the UI and the Homebridge processes will be restarted as per normal
  - This change will significantly decrease the Homebridge restart time on lower powered devices
  - No changes have been made to the `hb-service restart` command executed via the Terminal

### Other Changes

- **i18n:** Improvements to Russian language translations ([#554](https://github.com/oznu/homebridge-config-ui-x/pull/554), [#564](https://github.com/oznu/homebridge-config-ui-x/pull/564))
- **i18n:** Improvements to German language translations ([#555](https://github.com/oznu/homebridge-config-ui-x/pull/555), [#559](https://github.com/oznu/homebridge-config-ui-x/pull/559), [#563](https://github.com/oznu/homebridge-config-ui-x/pull/563), [#565](https://github.com/oznu/homebridge-config-ui-x/pull/565), [#567](https://github.com/oznu/homebridge-config-ui-x/pull/567))
- **i18n:** Improvements to Swedish language translations ([#561](https://github.com/oznu/homebridge-config-ui-x/pull/561))
- **i18n:** Improvements to Polish language translations ([#562](https://github.com/oznu/homebridge-config-ui-x/pull/562))

## v4.10.3 (2020-02-20)

### Other Changes

- **Config Editor:** Ensure the bridge port number is a valid number and automatically correct it on save if not ([#553](https://github.com/oznu/homebridge-config-ui-x/issues/553))
- **i18n:** Improvements to Polish language translations ([#551](https://github.com/oznu/homebridge-config-ui-x/pull/551))
- **i18n:** Improvements to Russian language translations ([#552](https://github.com/oznu/homebridge-config-ui-x/pull/552))

### Bug Fixes

- **Dashboard:** Fixed a bug that caused Homebridge to display as "Not Running" when the bridge port number was quoted as a string in the `config.json` ([#553](https://github.com/oznu/homebridge-config-ui-x/issues/553))

## v4.10.2 (2020-02-19)

### Other Changes

- **Dashboard:** Added more date formats to the Clock widget ([#463](https://github.com/oznu/homebridge-config-ui-x/issues/463))
- **Dashboard:** Adjusted method used to check if the Homebridge process is running
- **Config Editor:** Enabled code folding
- **Accessory Control:** Added a message to the "Add Room" modal explaining that the rooms created will not appear in HomeKit
- Updated npm dependencies

### Bug Fixes

- **UI:** Fixed the dropdown menu display on very small screens ([#540](https://github.com/oznu/homebridge-config-ui-x/issues/540))
- **Docker:** Fixed a bug that prevented the UI from restarting correctly when running the Debian Docker image

## v4.10.1 (2020-02-12)

### Other Changes

- **System:** The UI no longer requires a restart to apply changes to certain settings (such as theme, temperature units, sudo etc.)
- **Plugins:** Fixed a bug that caused duplicate help text in some circumstances ([#535](https://github.com/oznu/homebridge-config-ui-x/issues/535))
- **i18n:** Improvements to Polish language translations ([#527](https://github.com/oznu/homebridge-config-ui-x/pull/527))
- **i18n:** Improvements to German language translations ([#529](https://github.com/oznu/homebridge-config-ui-x/pull/529))
- **i18n:** Improvements to Russian language translations ([#531](https://github.com/oznu/homebridge-config-ui-x/pull/531))

## v4.10.0 (2020-02-05)

### Notable Changes

- **Plugins:** Added a confirmation box when uninstalling plugins
- **Plugins:** Added an option to have a plugin's config removed from the `config.json` when the plugin is being uninstalled (only plugins that implement the [Plugins Settings GUI](https://github.com/oznu/homebridge-config-ui-x/wiki/Developers:-Plugin-Settings-GUI) support this feature)
- **System:** The UI will now attempt to rebuild its own modules after a Node.js upgrade
- **System:** Added the ability for [`hb-service`](https://github.com/oznu/homebridge-config-ui-x/wiki/Homebridge-Service-Command) users to clear the Homebridge cached accessories from the UI (without doing a full Homebridge reset)
- **Dashboard:** Weather widget now supports local translations of the current weather description ([#515](https://github.com/oznu/homebridge-config-ui-x/issues/515))

### Other Changes

- **i18n:** Improvements to Polish language translations ([#519](https://github.com/oznu/homebridge-config-ui-x/pull/519))
- **hb-service:** Adjusted the [`hb-service rebuild`](https://github.com/oznu/homebridge-config-ui-x/wiki/Homebridge-Service-Command) command to just rebuild the modules used by Homebridge Config UI X. This command should now work to fix the modules used by Homebridge Config UI X on any setup - not just those using `hb-service` as a process supervisor
- **Accessory Control:** Minor tweaks to the Speaker accessory type
- Updated npm dependencies

## v4.9.0 (2020-01-29)

### Notable Changes

- **Accessory Control:** [@LaborEtArs](https://github.com/LaborEtArs) added support for Speaker and Battery Service accessory types ([#500](https://github.com/oznu/homebridge-config-ui-x/pull/500))

### Other Changes

- **i18n:** Improvements to Russian language translations ([#502](https://github.com/oznu/homebridge-config-ui-x/pull/502))
- **i18n:** Improvements to German language translations ([#512](https://github.com/oznu/homebridge-config-ui-x/pull/512))
- **Plugins:** Prevent the dynamic `users` config for the [homebridge-hue](https://github.com/ebaauw/homebridge-hue) plugin from being deleted when using the Plugin Config GUI ([#417](https://github.com/oznu/homebridge-config-ui-x/issues/417))
- **Accessory Control:** `CameraRTPStreamManagement` accessory types will no longer be displayed
- Updated npm dependencies

## v4.8.1 (2020-01-22)

### Notable Changes

- **hb-service:** Added an option to the [`hb-service`](https://github.com/oznu/homebridge-config-ui-x/wiki/Homebridge-Service-Command) to help users rebuild their Node.js modules after a major Node.js version update

### Bug Fixes

- **System:** Fixed an issue causing the UI to crash when running in a FreeBSD Jailed Shell ([#488](https://github.com/oznu/homebridge-config-ui-x/issues/488))
- **System:** Fixed an issue that may have caused Homebridge not to restart when a certain plugin was installed when running on Docker ([#494](https://github.com/oznu/homebridge-config-ui-x/issues/494))

## v4.8.0 (2020-01-18)

### Notable Changes

- **System:** Prevent in-app updates to the UI for Windows 10 users. Windows file-locking prevents online updates from completing successfully while Homebridge Config UI X is still running, this can leave Homebridge in an unstable state. After this update Windows users will need to manually stop the Homebridge service, then manually update the UI using npm. **Existing Windows 10 users:** please perform this update manually after stopping the Homebridge service!
- **Dashboard:** Added a Clock widget, users can select the time format they wish the clock to display ([#459](https://github.com/oznu/homebridge-config-ui-x/issues/459))
- **hb-service:** Added the ability for [`hb-service`](https://github.com/oznu/homebridge-config-ui-x/wiki/Homebridge-Service-Command) users to set the Homebridge `-D` and `-R` flags, as well as the `DEBUG` and `NODE_OPTIONS` environment variables directly from the UI ([#472](https://github.com/oznu/homebridge-config-ui-x/issues/472))

https://user-images.githubusercontent.com/3979615/72317538-b92b6780-36ed-11ea-8001-77921be18417.png

### Other Changes

- **i18n:** Improvements to Polish language translations ([#467](https://github.com/oznu/homebridge-config-ui-x/pull/467))
- **i18n:** Improvements to Swedish language translations ([#476](https://github.com/oznu/homebridge-config-ui-x/pull/476))
- **i18n:** Improvements to German language translations ([#482](https://github.com/oznu/homebridge-config-ui-x/pull/482))
- **Dashboard:** Node.js / npm version warning icons will now only show up if you are using an unsupported version of Node.js, the latest available version can still be viewed by hovering over the current version
- **Plugins**: Added seamless account linking support for the [Homebridge Honeywell Home](https://github.com/donavanbecker/homebridge-honeywell-home#readme) plugin
- **Plugins**: Added the ability for [Homebridge Ring](https://github.com/dgreif/ring/tree/master/homebridge) users to get their Ring account `refreshToken` directly from the UI ([#486](https://github.com/oznu/homebridge-config-ui-x/pull/486))

### Bug Fixes

- **System:** Fixed an issue causing the UI to crash when running in a FreeBSD Jailed Shell ([#461](https://github.com/oznu/homebridge-config-ui-x/issues/461))
- **System:** Prevent an unnecessary log message showing up in the logs on certain Linux distros ([#466](https://github.com/oznu/homebridge-config-ui-x/issues/466))
- **System:** Fixed a bug that caused the UI to crash when running in debug mode in production ([#469](https://github.com/oznu/homebridge-config-ui-x/issues/469))
- **Dashboard:** Fixed a bug where the "Plugin Status" icon was not changing when there were updates available ([#443](https://github.com/oznu/homebridge-config-ui-x/issues/443))
- **Auth:** Fixed a warning about a depreciated option that was in use ([#473](https://github.com/oznu/homebridge-config-ui-x/issues/473))
- **Config Editor:** Fixed an issue that prevented the on-screen keyboard from being able to be displayed after it was dismissed on an iPad Pro ([#480](https://github.com/oznu/homebridge-config-ui-x/issues/480))

## v4.7.0 (2020-01-11)

### New Dashboard

This release comes with a brand-new status dashboard that features a fully customisable, widget-based design. Users can decide which widgets they wish to enable and position and resize them as they like.

https://user-images.githubusercontent.com/3979615/71886653-b16d3f80-3190-11ea-9ff8-49dc4ae4fff0.png

New widgets include:

- **Homebridge Status Widget** - Homebridge version and update check, current Homebridge service status and Homebridge plugins update check
- **CPU Widget** - shows the current cpu load (now much more accurate) and CPU temperature when available, plus a graph of the last 0-10 minutes cpu load
- **Memory Widget** - shows the total and available memory (previously "Free" memory as show which is not a reliable indicator of "Available" memory), plus a graph of the last 0-10 minutes free memory
- **Uptime Widget** - shows the server uptime and the process uptime
- **QR Code Widget** - shows the pairing QR Code and Homebridge PIN
- **Homebridge Logs Widget** - shows the Homebridge logs stream
- **Homebridge Terminal Widget** - an interactive terminal (only available when interactive web terminals are enabled)
- **System Information Widget** - shows details about your server and homebridge setup
- **Weather Widget** - shows the current weather for the set location (may add a forecast later)
- **Accessories Widget** - display and control the accessories you select

### Simple Service Installer

This release expands the `hb-service` command to support macOS and Linux in addition to Windows 10. This command allows you to set up a Homebridge instance as a service in seconds.

Running `hb-service install` will set up Homebridge and Homebridge Config UI X to run as a service with auto-start on boot. The same command works across Linux, macOS and Windows 10.

https://user-images.githubusercontent.com/3979615/71888439-4291e580-3194-11ea-8687-a3d58f94ba47.gif

Notable Features:

- The UI will remain running even if there is an issue preventing Homebridge from starting
- Easily setup and manage multiple homebridge instances
- The ability to start, stop, restart and view the logs of your Homebridge instances using the `hb-service` commands
- [See the wiki for further details](https://github.com/oznu/homebridge-config-ui-x/wiki/Homebridge-Service-Command)

### New Config Editor

The config editor (non-mobile) has had the Ace Editor replaced with the [Microsoft Monaco Editor](https://microsoft.github.io/monaco-editor/) (the code editor that powers VS Code).

This allows for much more powerful JSON syntax checking, more helpful error messages and the new ability to detect duplicate keys in object (like when a second platforms[] array is added by mistake!).

https://user-images.githubusercontent.com/3979615/71890579-b635f180-3198-11ea-98ab-cc7b7263afd9.gif

In addition:

- Help text is now shown when hovering over the core components of the config.json
- Autocomplete of the bridge, plugins, ports and mdns objects
- Detect when accessory config has been added to the platform array, or vice versa
- Warnings when the JSON does not match what is allowed by Homebridge

### Other Changes

- **Logs:** URLs in the log output are now clickable
- **Status:** CPU utilization is now shown for Windows 10 users
- **Status:** CPU temperature option, `temp`, has been removed, the CPU temperature will now automatically be displayed where possible on Linux and Windows
- **System:** Removed the `websocketCompatibilityMode` option, this setting is now the default for all users
- **Terminal:** The terminal now automatically respawns the shell if the shell is terminated by the user (e.g, when using CTRL+D)
- **Accessory Control:** The right click handler on accessory tiles has been removed and replaced with a clickable cog icon in the top right hand side of each tile
- **Themes:** The legacy Dark Mode (v1) has been removed, users will be migrated to the new Dark Mode automatically
- **i18n:** Improvements to Simplified Chinese language translations ([#431](https://github.com/oznu/homebridge-config-ui-x/pull/431))
- **i18n:** Improvements to German language translations ([#444](https://github.com/oznu/homebridge-config-ui-x/pull/444))
- **i18n:** Improvements to Spanish language translations ([#445](https://github.com/oznu/homebridge-config-ui-x/pull/445))
- **i18n:** Improvements to Polish language translations ([#446](https://github.com/oznu/homebridge-config-ui-x/pull/446))
- Updated npm dependencies

### Bug Fixes

- **System:** Fixed a bug that prevented the Windows 10 service installer (`hb-service`) from working when the user's login name contained spaces
- **Linux:** Fixed a bug where the custom shutdown command was executing the custom restart command instead ([#442](https://github.com/oznu/homebridge-config-ui-x/issues/442))

## v4.6.7 (2019-12-24)

### Bug Fixes

- **System:** The Windows 10 service installer (`hb-service`) now configures the system firewall

## v4.6.6 (2019-12-17)

### Bug Fixes

- **Accessory Control:** Fixed a bug that causes some accessory states not to update ([#426](https://github.com/oznu/homebridge-config-ui-x/issues/426))

### Other Changes

- Updated npm dependencies

## v4.6.5 (2019-12-07)

### Notable Changes

- **i18n:** Norwegian language (no) translation added by [@fmandal](https://github.com/fmandal) ([#420](https://github.com/oznu/homebridge-config-ui-x/pull/420))

### Other Changes

- Updated npm dependencies

## v4.6.4 (2019-11-24)

### Notable Changes

- **Themes:** Dark mode is now darker

### Other Changes

- Updated npm dependencies

## v4.6.3 (2019-10-27)

### Notable Changes

- **Config Editor:** Improved Validation: Config in the `platforms` and `accessories` arrays are now checked to ensure they match the structure expected by Homebridge
- **Auth:** If the `auth.json` file is corrupted or empty it will be recreated with the default credentials

### Bug Fixes

- **i18n:** Swedish language improvements ([#410](https://github.com/oznu/homebridge-config-ui-x/pull/410))

### Other Changes

- Updated npm dependencies

## v4.6.2 (2019-10-08)

### Notable Changes

- **Theme:** Added new "Default" theme, the default theme will automatically switch between a "Light Mode" theme (Teal) and a "Dark Mode" theme based on the client operating system's dark mode preferences
- **i18n:** Swedish language translation added by [@DewGew](https://github.com/DewGew) ([#404](https://github.com/oznu/homebridge-config-ui-x/pull/404))

### Bug Fixes

- **i18n:** German language improvements ([#365](https://github.com/oznu/homebridge-config-ui-x/pull/365), [#388](https://github.com/oznu/homebridge-config-ui-x/pull/388))
- **i18n:** Polish language improvements ([#395](https://github.com/oznu/homebridge-config-ui-x/pull/395))
- **i18n:** French language improvements ([#400](https://github.com/oznu/homebridge-config-ui-x/pull/400))
- **System:** Perform self-updates offline when using Docker - latest [oznu/homebridge](https://github.com/oznu/docker-homebridge) docker image required ([docker-homebridge#220](https://github.com/oznu/docker-homebridge/issues/220))

## v4.6.1 (2019-08-24)

### Bug Fixes

- **Theme:** Improved visibility of user profiles in the new dark mode theme ([#363](https://github.com/oznu/homebridge-config-ui-x/issues/363))
- **Accessory Control:** Fix an issue causing errors when discovering instances in some circumstances ([#370](https://github.com/oznu/homebridge-config-ui-x/issues/370))
- **i18n:** Bulgarian language improvements ([#364](https://github.com/oznu/homebridge-config-ui-x/issues/364))
- **i18n:** German language improvements ([#365](https://github.com/oznu/homebridge-config-ui-x/pull/365))

## v4.6.0 (2019-08-16)

### New Features

- **Plugins:** Added support for configuring the new [Homebridge Google Smart Home Plugin](https://github.com/oznu/homebridge-gsh). This plugin allows you to control supported Homebridge accessories from any Google Home Smart Speaker, Google Assistant, or the Google Home mobile app on iOS and Android
- **Accessory Control:** Multi-instance support. You can now control accessories from multiple Homebridge instances
  - All instances you want to control must have the same PIN, be on the same network, and running in insecure mode
  - Your other instances are automatically discovered, however you can blacklist instances you don't want to control using the plugin settings
  - Due to the changes required to identify accessories across multiple instances your room/accessory layout will be reset after upgrading
- **System:** Added a new feature to help set up and run Homebridge and Homebridge Config UI X as a service on Windows 10

### Notable Changes

- **Plugins:** The "last updated" date is now displayed when searching for plugins to install ([#336](https://github.com/oznu/homebridge-config-ui-x/pull/336))
- **Logs:** Increased the default number of lines to show for the "Log from File" method from 200 to 500 ([#339](https://github.com/oznu/homebridge-config-ui-x/issues/339))
- **Accessory Control:** Accessory tiles now animate when clicked/pressed, similar to how they behave in the native iOS Home app
- **Accessory Control:** Accessory characteristics (on, off, brightness etc.) now update immediately when changed in HomeKit (previously there was up to a 3-second delay)
- **i18n:** Bulgarian language translation added by [@mafyata](https://github.com/mafyata)
- **i18n:** Added translation support for accessory states and labels ([#342](https://github.com/oznu/homebridge-config-ui-x/pull/342))
  - If you're still seeing English labels, we need your help translating the new values for your language, [get started here](https://github.com/oznu/homebridge-config-ui-x/tree/master/ui/src/i18n)
- **Theme:** The dark mode theme has received a makeover, if you prefered the old dark mode you can switch back in the plugin settings

### Bug Fixes

- **i18n:** Improve German Translations ([#328](https://github.com/oznu/homebridge-config-ui-x/pull/328))
- **i18n:** Improve Polish Translations ([#328](https://github.com/oznu/homebridge-config-ui-x/pull/338))
- **i18n:** The Restart Homebridge page is now translated again ([#342#issuecomment-519499941](https://github.com/oznu/homebridge-config-ui-x/issues/342#issuecomment-519499941))
- **Auth:** Disable auto-capitalization for username fields on mobile browsers ([#325](https://github.com/oznu/homebridge-config-ui-x/pull/325))
- **Accessory Control:** Fixed bug preventing switches correctly reflecting their state when on ([#343](https://github.com/oznu/homebridge-config-ui-x/pull/343))
- **Accessory Control:** Removed outline around modal close buttons ([#349](https://github.com/oznu/homebridge-config-ui-x/pull/349))
- Fixed a bug that prevented the UI automatically reloading after an update

### Other Changes

- Updated npm dependencies
- Upgraded Angular from v8.0.0 to v8.2.0

## v4.5.1 (2019-06-14)

### Bug Fixes

- Fixed a display issues on iOS ([#322](https://github.com/oznu/homebridge-config-ui-x/issues/322))
- Fixed an issue causing users to be logged out before their session had expired

## v4.5.0 (2019-06-12)

### Notable Changes

- **Accessory Control:** Added basic support for "Window Covering" accessories ([#224](https://github.com/oznu/homebridge-config-ui-x/issues/224))
- **Accessory Control:** Added basic support for "Television" accessories: on, off, current input display ([#47#issuecomment-479768040](https://github.com/oznu/homebridge-config-ui-x/issues/47#issuecomment-479768040))
- **Accessory Control:** Added support for "Contact Sensor" accessories ([#47#issuecomment-437576223](https://github.com/oznu/homebridge-config-ui-x/issues/47#issuecomment-437576223))

### Other Changes

- Updated npm dependencies
- Upgraded Angular from v7.2.15 to v8.0.0
- The footer links on the status page are now stuck to the bottom of the page, rather than the end of the content
- Update Content Security Policy to allow remote images from `https://user-images.githubusercontent.com` in plugin Change Logs / Release Notes

## v4.4.5 (2019-06-02)

### Bug Fixes

- Fixed a bug that caused the UI to stop responding for some users ([#299](https://github.com/oznu/homebridge-config-ui-x/issues/299))

### Other Changes

- Updated npm dependencies

## v4.4.4 (2019-05-30)

### Other Changes

- **Config Editor:** Prevent _Smart Punctuation_ autocorrect in the config editor on mobile devices ([#313](https://github.com/oznu/homebridge-config-ui-x/issues/313))

## v4.4.3 (2019-05-28)

### Notable Changes

- **Auth:** Ensure the JWT token was generated by the current instance of the UI, if not clear the token and logout ([#307](https://github.com/oznu/homebridge-config-ui-x/issues/307))

### Other Changes

- Add an on-screen warning when attempting to install/update/uninstall a plugin, or view the logs on unsupported versions of Node.js ([#305](https://github.com/oznu/homebridge-config-ui-x/issues/305))
- Added some more detailed log message to help when users are not able to log in, need to reset their password, are unable to view accessories

## v4.4.2 (2019-05-19)

### Other Changes

- **Plugins:** Added extra logging to try and investigate the cause of [#299](https://github.com/oznu/homebridge-config-ui-x/issues/299)
- Provide a more detailed error with steps to resolve if the `node-pty` module fails to load (after a Node.js update for example)
- Added a warning message in the logs letting the user know if their Node.js version is too low (anything less than 8.15.1)
- Updated npm dependencies

## v4.4.1 (2019-05-16)

### Notable Changes

- Node.js v12 is now supported ([#277](https://github.com/oznu/homebridge-config-ui-x/issues/277))
- **Plugins:** Added a check before a plugin is installed to test for write access to the target directory if sudo mode is not enabled - this should result in a more helpful message being displayed when a plugin fails to install due to lack of permissions
- **Docker:** Ensure the node_modules directory is present after all plugins are uninstalled

### Other Changes

- Updated npm dependencies

## v4.4.0 (2019-05-07)

### Notable Changes

- **Plugins:** Allow plugins to specify only a single config block should exist in the Plugin Setting GUI ([#290](https://github.com/oznu/homebridge-config-ui-x/issues/290))
- **Plugins:** The plugin will no longer log with timestamps when homebridge is started with `-T` ([#288](https://github.com/oznu/homebridge-config-ui-x/issues/288))
- **Plugins:** The plugin logs are now prefixed with the name defined in the `config.json` ([#288](https://github.com/oznu/homebridge-config-ui-x/issues/288))
- **Auth:** Display a warning if the time on the server varies to greatly from time on the client which could cause mysterious login issues

### Bug Fixes

- **Plugins:** Fixed a bug preventing users adding additional elements to an array with the Plugin Setting GUI ([#289](https://github.com/oznu/homebridge-config-ui-x/issues/289))
- **Plugins:** Fixed an issue preventing the plugins tab from loading when the npm registry was slow to respond ([#284](https://github.com/oznu/homebridge-config-ui-x/issues/284))
- **Plugins:** Fixed an issue that prevented plugins from displaying for some users ([#284](https://github.com/oznu/homebridge-config-ui-x/issues/284))
- **Plugins:** Searching for the exact name of a plugin will return a result even if the [npm registry search is not working](https://status.npmjs.org/incidents/qg46dsfk1vt2)

### Other Changes

- Updated npm dependencies
- Bundle some dependencies using `bundledDependencies` in the `package.json` to try and reduce installation errors

## v4.3.0 (2019-05-05)

### Notable Changes

- **Homebridge:** Added `homebridgePackagePath` to allow users to define where the Homebridge module is installed if it's not installed globally ([#280](https://github.com/oznu/homebridge-config-ui-x/issues/280))

### Other Changes

- Updated npm dependencies
- **Wiki**: Created [wiki page](https://github.com/oznu/homebridge-config-ui-x/wiki/Config-Options) showing all available config options

## v4.2.0 (2019-05-03)

### Notable Changes

- **Plugins:** Plugins that need updating are now correctly displayed at the top of the list ([#275](https://github.com/oznu/homebridge-config-ui-x/issues/275))
- **Plugins:** The status/homepage will now display a notice if you have any out-of-date plugins ([#200](https://github.com/oznu/homebridge-config-ui-x/issues/200))
- **Config:** The "Backup Config" feature is back ([#279](https://github.com/oznu/homebridge-config-ui-x/issues/279))

## v4.1.0 (2019-04-28)

### Notable Changes

- **i18n:** Italian language translation added by [@cyberfafu](https://github.com/cyberfafu)

### Other Changes

- Updated npm dependencies

## v4.0.6 (2019-04-22)

### Bug Fixes

- Fixed issue causing the UI to crash when `platforms` was not present in the Homebridge `config.json` ([#263](https://github.com/oznu/homebridge-config-ui-x/issues/263))

### Other Changes

- Updated npm dependencies

## v4.0.5 (2019-04-21)

### Bug Fixes

- Fixed issue preventing the web service from loading correctly in config-less [oznu/homebridge](https://github.com/oznu/docker-homebridge) docker containers ([#262](https://github.com/oznu/homebridge-config-ui-x/issues/262))

## v4.0.4 (2019-04-20)

### Bug Fixes

- Check for IPv6 interfaces before attempting to listen on `::` ([#261](https://github.com/oznu/homebridge-config-ui-x/issues/261))

### Other Changes

- Added `host` config option to allow users to manually specify which interface/ip address the web interface should listen on

## v4.0.3 (2019-04-20)

### Bug Fixes

- Fixed bug that prevented the web service listening on IPv6 interfaces ([#260](https://github.com/oznu/homebridge-config-ui-x/issues/260))

## v4.0.2 (2019-04-19)

### Notable Changes

- Added `websocketCompatibilityMode` option for users who are having issues with WebSocket connections ([#238](https://github.com/oznu/homebridge-config-ui-x/issues/238))

### Other Changes

- Updated npm dependencies

## v4.0.1 (2019-04-17)

### Bug Fixes

- Fixed resolving of custom plugin path for non-Docker installations

## v4.0.0 (2019-04-16)

### Breaking Changes

- **Auth:** The Basic Authentication option has been removed. Users who have Basic Authentication enabled will be swapped to Form Authentication
- **Reverse Proxy:** Some users who have set up a reverse proxy and defined the websocket path will need to swap the WebSocket endpoint from `/wsocket` to `/socket.io`
  - _If you are using the reverse proxy templates from the [wiki](https://github.com/oznu/homebridge-config-ui-x/wiki/) no changes are required_
- **Node.js Version:** Dropping support for Node 7 and below, this plugin now requires Node.js v8.15.1 or higher on Linux and v10 or higher on Windows

### Notable Changes

- **Plugins:** Before updating a Homebridge plugin the release notes from GitHub will be shown where possible ([#233](https://github.com/oznu/homebridge-config-ui-x/issues/233))
- **Plugins:** A corrupt plugin will no longer prevent all the installed plugins from being displayed ([#252](https://github.com/oznu/homebridge-config-ui-x/issues/252))
- **i18n:** Turkish language translation added by [@btutal](https://github.com/btutal)
- **Theme:** The default theme for new installations is now `teal` instead of `red`
- **Auth:** Ability to customise the session timeout
- **System:** Added the ability for the plugin to run as a separate service rather than a Homebridge plugin, this will allow users who have configured this feature to manage their server even if Homebridge is crashing due to a bad config / other issue
  - Previously this has only been supported, and the default setup, when running in Docker ([oznu/homebridge](https://github.com/oznu/docker-homebridge))

### Other Changes

- The code base has been refactored
- Client side changes include:
  - Swapped from `ui-router` to `@angular/router` for page routing
  - Now using `socket.io` for WebSockets
  - Split code into modules
  - Lazy load modules on demand
- Server side changes include:
  - Swapped from Express to the [Nest.js](https://nestjs.com/) framework with Fastify
  - Swapped from `ws` to `socket.io` for WebSockets - while I do prefer to use the `ws` library, the syntastic sugar provided by Socket.io simplified the code base
  - Split code into modules
  - Packaged code is now combined with Webpack, this should reduce startup times on slow I/O systems like the Raspberry Pi

## v3.11.0 (2019-04-03)

### Notable Changes

- **Auth:** The Basic Authentication option has been depreciated. Users should switch to Form Authentication instead (the default)

### Other Changes

- Swap to using a prebuilt version of the node-pty package to try and reduce errors during installation
- Updated other npm dependencies

## v3.10.0 (2019-03-23)

### Notable Changes

- **Themes:** Dark mode and other themes added by [@RaymondMouthaan](https://github.com/RaymondMouthaan) ([#236](https://github.com/oznu/homebridge-config-ui-x/pull/236))
- **Themes:** Make it easier to see that there are three separate links at the bottom of ths status page by adding hover effect ([#230](https://github.com/oznu/homebridge-config-ui-x/issues/230))

## v3.9.7 (2019-03-16)

### Notable Changes

- **i18n:** Dutch language translation added by [@RaymondMouthaan](https://github.com/RaymondMouthaan)

### Other Changes

- Updated Angular to 7.2.9
- Updated other npm dependencies

## v3.9.6 (2019-02-04)

### Notable Changes

- **i18n:** Spanish language translation added by [@Rubenfer](https://github.com/Rubenfer)

## v3.9.5 (2019-02-02)

### Notable Changes

- **i18n:** Japanese language translation added by [@gaojie429](https://github.com/gaojie429)

### Other Changes

- Updated Angular from 7.2.0 -> 7.2.3
- Updated other npm dependencies

## v3.9.4 (2019-01-15)

### Other Changes

- Updated `xterm` dependency to fix [CVE-2019-0542](https://cve.mitre.org/cgi-bin/cvename.cgi?name=CVE-2019-0542)
- Updated Angular from 7.1.0 -> 7.2.0
- Updated other npm dependencies

## v3.9.3 (2019-01-05)

### Notable Changes

- **i18n:** Improvements to Polish language translation ([#192](https://github.com/oznu/homebridge-config-ui-x/pull/192))
- **i18n:** Improvements to Simplified Chinese language translations ([#195](https://github.com/oznu/homebridge-config-ui-x/pull/195))
- **Accessory Control:** Added ability to lock the accessory layout ([#197](https://github.com/oznu/homebridge-config-ui-x/issues/197))

## v3.9.2 (2018-12-18)

### Notable Changes

- **i18n:** Improvements to Polish language translation ([#186](https://github.com/oznu/homebridge-config-ui-x/pull/186))
- **i18n:** Hungarian language translation added by Nagy Attila
- **i18n:** Traditional Chinese language translation added by [@r951236958](https://github.com/r951236958)
- **i18n:** Improved i18n capabilities to support both Simplified and Traditional Chinese translations

### Bug Fixes

- Fixed a bug that prevented errors being handled correctly by the client

## v3.9.1 (2018-12-03)

### Notable Changes

- **i18n:** Improvements to German language translation ([#174](https://github.com/oznu/homebridge-config-ui-x/pull/174))
- **Auth:** Fixed bug preventing login when credentials were autofilled in Chrome ([#175](https://github.com/oznu/homebridge-config-ui-x/issues/175))
- **Plugins:** Prevent invalid link to plugin homepage being displayed if the URL is not known ([#178](https://github.com/oznu/homebridge-config-ui-x/issues/178))

### Other Changes

- Updated Angular from 6.1.9 to 7.1.1
- Updated npm dependencies

## v3.9.0 (2018-11-03)

### Notable Changes

- **Accessory Control:** Added ability for accessories to be assigned custom names; right click to access the accessory config/info panel ([#156](https://github.com/oznu/homebridge-config-ui-x/issues/156))
- **Accessory Control:** Added ability for accessories to be hidden ([#84](https://github.com/oznu/homebridge-config-ui-x/issues/84))
- **i18n:** Improvements to French language translation ([#169](https://github.com/oznu/homebridge-config-ui-x/pull/169))

### Other Changes

- **Auth:** removed some unnecessary log messages ([#171](https://github.com/oznu/homebridge-config-ui-x/issues/171))
- Updated npm dependencies

## v3.8.11 (2018-10-06)

### Notable Changes

- **i18n:** Improvements to French language translation ([#162](https://github.com/oznu/homebridge-config-ui-x/pull/162))

### Other Changes

- Updated Angular to 6.1.9
- Updated npm dependencies

## v3.8.10 (2018-09-04)

### Notable Changes

- **i18n:** Simplified Chinese language translation added by [@niinaranpo](https://github.com/niinaranpo)

### Other Changes

- Updated Angular to 6.1.6
- Updated npm dependencies

## v3.8.9 (2018-08-06)

### Bug Fixes

- **i18n:** Improve Russian Translations ([#146](https://github.com/oznu/homebridge-config-ui-x/pull/146))

### Other Changes

- Updated Angular to 6.1.1
- Updated npm dependencies

## v3.8.8 (2018-07-30)

### Notable Changes

- **i18n:** Czech language translation added by [@HonzaaD](https://github.com/HonzaaD)
- **i18n:** Russian language translation added by [@Caribsky](https://github.com/Caribsky)
  - User contributions to the non-english translations are always welcome, [click here](https://github.com/oznu/homebridge-config-ui-x/blob/master/CONTRIBUTING.md#contributing-to-translations) for details on how you can help

### Bug Fixes

- **Config Editor:** Backup button actually downloads up the `config.json` now ([#144](https://github.com/oznu/homebridge-config-ui-x/issues/144))
- **Config Editor:** Fixed issued using config editor on mobile devices ([#131](https://github.com/oznu/homebridge-config-ui-x/issues/131))
- **Accessory Control:** Accessory layout changes are now persistent again

## v3.8.7 (2018-07-28)

### Notable Changes

- **Accessory Control:** Long-clicking a lightbulb with no additional characteristics (e.g. brightness) no longer opens a modal ([#47#issuecomment-405089113](https://github.com/oznu/homebridge-config-ui-x/issues/47#issuecomment-405089113))
- **Accessory Control:** Right-clicking an accessory on a non-mobile device will bring up a modal showing all accessory characteristics and other information
- **i18n:** Polish language translation added by [@mientki](https://github.com/mientki)
  - User contributions to the non-english translations are always welcome, [click here](https://github.com/oznu/homebridge-config-ui-x/blob/master/CONTRIBUTING.md#contributing-to-translations) for details on how you can help

## v3.8.6 (2018-07-27)

### Bug Fixes

- **Config Editor:** Backup button more reliable ([#135](https://github.com/oznu/homebridge-config-ui-x/issues/135))
- **Accessory Control:** Refresh all accessories when one is changed to ensure the dashboard is up-to-date ([#136](https://github.com/oznu/homebridge-config-ui-x/issues/136))

### Other Changes

- Updated Angular to 6.1.0
- Updated npm dependencies

## v3.8.5 (2018-06-15)

### Bug Fixes

- Handle loading config schema for [@homebridge](https://www.npmjs.com/org/homebridge) plugins correctly

## v3.8.4 (2018-06-14)

### Notable Changes

- Made `config.json` saves a bit more robust in an attempt to fix ([#122](https://github.com/oznu/homebridge-config-ui-x/issues/122))
- Added `proxyHost` config option to make running behind a reverse proxy easier ([#119](https://github.com/oznu/homebridge-config-ui-x/issues/119))

## v3.8.3 (2018-06-07)

### Notable Changes

- Fixes to German Translation ([#116](https://github.com/oznu/homebridge-config-ui-x/pull/116))
- Allow web terminal access on Linux-based hosts _only_ if a certain environment variable is set ([#110](https://github.com/oznu/homebridge-config-ui-x/issues/110))
  - Homebridge must be running with the `HOMEBRIDGE_CONFIG_UI_TERMINAL=1` environment variable to access the terminal

## v3.8.2 (2018-06-06)

### Other Changes

- Minor bug fixes
- Updated npm dependencies

## v3.8.0 (2018-06-03)

### Notable Changes

- Added support for non-english translations ([#102](https://github.com/oznu/homebridge-config-ui-x/issues/102))
  - German translation added with the assistance of [@razer4908](https://github.com/razer4908)
  - French translation added by [@the0neyouseek](https://github.com/the0neyouseek) ([#105](https://github.com/oznu/homebridge-config-ui-x/pull/105))
  - Language is selected automatically based on browser settings
  - If you want to contribute to the translation work please see [CONTRIBUTING.md](https://github.com/oznu/homebridge-config-ui-x/blob/master/CONTRIBUTING.md#contributing-to-translations)
- Imperial display units now apply to temperature sensors and thermostat accessories ([#96](https://github.com/oznu/homebridge-config-ui-x/issues/96))

### Other Changes

- Updated npm dependencies
- Config changes for the UI should require a full page refresh less often

## v3.7.0 (2018-05-31)

### Notable Changes

- Added support for imperial temperature display units ([#96](https://github.com/oznu/homebridge-config-ui-x/issues/96))

## v3.6.6 (2018-05-26)

### Notable Changes

- **ui**: upgraded from Angular 5.x to 6.x
- updated npm dependencies

## v3.6.5 (2018-05-20)

### Notable Changes

- Updated npm dependencies

## v3.6.3 (2018-05-10)

### Notable Changes

- Removed the `nsp` package as the tool has been discontinued, vulnerability scanning is being added to `npm` natively
- Updated npm dependencies

## v3.6.2 (2018-05-09)

### Other Changes

- Updated npm dependencies
- Errors will no longer be thrown if a plugin is installed with CVSS alerts lower than 4 (Low Risk)

## v3.6.1 (2018-05-08)

### Bug Fixes

- Fixed bug that could cause plugins that take a long time to install or upgrade to fail

## v3.6.0 (2018-05-08)

### Notable Changes

- **Beta Feature**: Initial implementation of GUI/form based setup for supported plugins
- Added support for optional native HTTPS / SSL ([#68](https://github.com/oznu/homebridge-config-ui-x/issues/68), [#35](https://github.com/oznu/homebridge-config-ui-x/issues/35))
- The Log Viewer config options have changed, existing options have been depreciated, see [README](https://github.com/oznu/homebridge-config-ui-x#log-viewer-configuration) for details
- Docker users may now configure this plugin using the `config.json` or the new plugin GUI/form config method
- Added metadata tag allow using plugin as a full screen web app on iOS ([#88](https://github.com/oznu/homebridge-config-ui-x/issues/88))
- Added ability to restore and cleanup `config.json` backups ([#77](https://github.com/oznu/homebridge-config-ui-x/issues/77))

### Other Changes

- Added [Content-Security-Policy](https://developer.mozilla.org/en-US/docs/Web/HTTP/CSP) headers
- Links to external sites now have `rel="noopener noreferrer"`
- Links in plugin-author generated markdown (e.g. change logs, plugin config) are now opened in a new tab
- When on the status page, the browser will refresh automatically if the client version does not match the server version
- Updated npm dependencies

### Bug Fixes

- Fixed bug that caused homebridge to crash when using Log Viewer on Windows 10

## v3.5.5 (2018-04-21)

### Bug Fixes

- Ensure forked process is killed if Homebridge is not running in a different way (@Damien via Slack & [#86](https://github.com/oznu/homebridge-config-ui-x/issues/86))

## v3.5.4 (2018-04-19)

### Notable Changes

- Added `wsocket` prefix to websocket connection to make reverse proxying easier for some users ([#85](https://github.com/oznu/homebridge-config-ui-x/issues/85))

## v3.5.3 (2018-04-16)

### Bug Fixes

- Fixed bug that could prevent the plugin from displaying in the browser after an update unless the cache was cleared ([#82](https://github.com/oznu/homebridge-config-ui-x/issues/82))
- Ensure forked process is killed if Homebridge is not running ([#83](https://github.com/oznu/homebridge-config-ui-x/issues/83))

## v3.5.2 (2018-04-15)

### Notable Changes

- Accessory Control: Added message explaining that accessory control is disabled when navigating to `/accessories` when insecure mode is not enabled
- Updated README to contain link to the [Enabling Accessory Control](https://github.com/oznu/homebridge-config-ui-x/wiki/Enabling-Accessory-Control) wiki article

## v3.5.1 (2018-04-12)

### Bug Fixes

- Docker: Fixed a bug that prevented users saving settings

## v3.5.0 (2018-04-12)

### Notable Changes

- This plugin now runs in a separate thread to the main homebridge process ([#75](https://github.com/oznu/homebridge-config-ui-x/issues/75))
  - This can be disabled by setting `noFork` to `true` in the plugin config
- Added ability to set a custom image for the login screen using the `loginWallpaper` option ([#34](https://github.com/oznu/homebridge-config-ui-x/issues/34))
- Updated npm dependencies

## v3.4.1 (2018-04-06)

### Notable Changes

- Added link to plugin homepage (GitHub, BitBucket, etc.) ([#74](https://github.com/oznu/homebridge-config-ui-x/issues/74))
- Updated npm dependencies

### Bug Fixes

- Suppress npm update warnings in log output ([#66](https://github.com/oznu/homebridge-config-ui-x/issues/66))

## v3.4.0 (2018-03-22)

### Notable Changes

- Added Docker Settings page where users can adjust the following ([#64](https://github.com/oznu/homebridge-config-ui-x/pull/64)):
  - Toggle Homebridge Insecure / Debug Mode
  - UI Theme Color
  - UI Auth Mode (Form, Basic, None)
- Added the ability to set the path to the temp file using `HOMEBRIDGE_CONFIG_UI_TEMP` when running in Docker ([#62](https://github.com/oznu/homebridge-config-ui-x/issues/62))

### Bug Fixes

- Log viewer terminal now adjusts the size of the pty shell according to the size of the browser window

## v3.3.1 (2018-03-17)

### Bug Fixes

- Prevent zoom when using the config editor on iOS (@Yanni via Homebridge Slack)
- Prevent the deletion of an admin user if there are no other admin users ([docker-homebridge#83](https://github.com/oznu/docker-homebridge/issues/83))
- Fixed issue that prevented installed plugins from loading if one was missing a description in it's `package.json` ([#59](https://github.com/oznu/homebridge-config-ui-x/issues/59))

## v3.3.0 (2018-03-16)

### Notable Changes

- Added ability for Linux users to shut down and restart the server Homebridge is running on ([#39](https://github.com/oznu/homebridge-config-ui-x/issues/39))
- Updated npm dependencies

## v3.2.1 (2018-03-13)

### Bug Fixes

- Fixed issue that prevented plugin scan from working on Windows ([#53](https://github.com/oznu/homebridge-config-ui-x/issues/53))
- Fixed missing css class `.bg-yellow`

## v3.2.0 (2018-03-12)

### Notable Changes

- Display plugin `CHANGELOG.md` after updating if it exists ([#51](https://github.com/oznu/homebridge-config-ui-x/issues/51))

### Bug Fixes

- Prevent users accidentally removing homebridge-config-ui-x using the web app

## v3.1.2 (2018-03-11)

### Bug Fixes

- Fixed an issue that prevented adding a new room to the accessories page in Safari ([#47#issuecomment-372101867](https://github.com/oznu/homebridge-config-ui-x/issues/47#issuecomment-372101867))

## v3.1.1 (2018-03-11)

### Bug Fixes

- Fixed missing css class `.bg-red`

## v3.1.0 (2018-03-10)

### Notable Changes

- Added features just for [oznu/homebridge](https://github.com/oznu/docker-homebridge) docker container users ([#48](https://github.com/oznu/homebridge-config-ui-x/pull/48))
  - Ability to access docker container terminal
  - Ability to edit `startup.sh` script
  - Ability to restart entire docker container

## v3.0.1 (2018-03-10)

### Notable Changes

- Updated npm dependencies
- Material Icons now loaded from local package
- Swapped to the core mdbootstrap library to fix nav drop down menus

### Bug Fixes

- The mobile menu will now close when a nav item is clicked

## v3.0.0 (2018-03-08)

### Notable Changes

- Ability to view and control accessories ([#46](https://github.com/oznu/homebridge-config-ui-x/pull/46))
- Scan installed and updated plugins for vulnerabilities and malware ([#37#issuecomment-370698122](https://github.com/oznu/homebridge-config-ui-x/issues/37#issuecomment-370698122))
- Display current version of node and homebridge-config-ui-x on the status page ([#40](https://github.com/oznu/homebridge-config-ui-x/issues/40))
- Set the homebridge title to match the homebridge instance name ([#38](https://github.com/oznu/homebridge-config-ui-x/issues/38))

### Bug Fixes

- Non-admin users now have restricted access ([#37#issuecomment-368346991](https://github.com/oznu/homebridge-config-ui-x/issues/37#issuecomment-368346991))

## v2.7.1 (2018-03-03)

### Bug Fixes

- Ensure log process is killed after closing the page on older linux systems ([#41](https://github.com/oznu/homebridge-config-ui-x/issues/41))

## v2.7.0 (2018-02-21)

### Notable Changes

- Added mobile app icons provided by [@DJay-X](https://github.com/DJay-X) ([#34](https://github.com/oznu/homebridge-config-ui-x/issues/34))

## v2.6.3 (2018-02-18)

### Bug Fixes

- Fixed config screen not displaying correctly on some devices ([#31](https://github.com/oznu/homebridge-config-ui-x/issues/31))

## v2.6.2 (2018-02-17)

### Bug Fixes

- Fixed bug that prevented log file session closing when using sudo mode ([#29](https://github.com/oznu/homebridge-config-ui-x/issues/29))

## v2.6.1 (2018-02-17)

### Bug Fixes

- Use registry.npmjs.org to search for plugins ([#30](https://github.com/oznu/homebridge-config-ui-x/issues/30))
