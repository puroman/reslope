# Reslope phone app

The start of an app for iPhone and Android, built on Expo and React Native. It asks for the address of your server, says whether the app can use it, and signs you in with the phone's browser. You can add more servers and accounts and switch between them. It shows your artifacts with their pictures and opens every one on the whole screen. The browser opens only when you ask for it. It runs in an iOS simulator and an Android emulator. [The help page](../../docs/PHONE.md) is for people who use it.

From the repository root, with Bun 1.5:

```sh
bun install
bun run --cwd apps/mobile bundle
```

`bundle` writes the JavaScript for both systems to `apps/mobile/dist`. Expo's command line needs Node.js 22.13 or later, or 24.3 or later.

## Open an artifact from the Home Screen

From the menu on a library card or **More** in the reader, choose **Add to Home Screen**. By default, the shortcut shows **Reslope** and a generic icon. Turn on **Personalize shortcut** to choose another name or icon. These details can remain visible after sign-out.

- **Android.** Tap **Request shortcut**, then confirm in the launcher. A request alone does not place the icon. If the launcher does not support pinning, use [the browser](../web/README.md#install-an-artifact) instead.
- **iPhone and iPad.** Tap **Prepare shortcut**. In Apple's Shortcuts app, create a shortcut with Reslope's **Open Artifact** action. Choose the entry identified on the confirmation screen. Use the shortcut's details to **Add to Home Screen** and choose its final name and icon there. You can stop before adding it.

A shortcut checks the original account and opens the latest accessible version. If you have signed out, sign back in with that account. When offline, only a matching copy you have already kept on this device can open. Removing a Home Screen icon leaves the artifact, sidebar pin and offline copy alone. To remove the Apple shortcut as well, delete it in Shortcuts.

## TestFlight updates

Only official iOS builds opt in. In the release shell, export `RESLOPE_TESTFLIGHT=1`
before generating the iOS project and keep it set through the archive. Check that
`ios/Reslope/Supporting/Expo.plist` enables updates on the `testflight` channel.
Without this variable, builds use the embedded bundle and never contact the update service.

The app starts from its last usable bundle while it checks for an update. A download
takes effect at the next cold start, or with **Update ready** in **Settings**. Below, **Settings** shows
the release, the build and when the running update was made: "Reslope 0.5.0 (16) · Update 31 Dec, 07:35".
The release is the version in the repository's `package.json`, so an update can bring a newer one. For an approved JavaScript or asset fix, run
`RESLOPE_TESTFLIGHT=1 bunx eas-cli update --channel testflight --platform ios --environment production --message "Describe the fix"`
from this folder. Compare the iOS runtime fingerprint with the installed build first.
A different fingerprint needs a new archive. To withdraw a faulty update, use
`bunx eas-cli update:rollback` with the same variable set and select the affected
channel and runtime.

## Run it on a simulator or an emulator

Both builds first write the Xcode or Gradle project from `app.json`. The `ios` and `android` folders are not in Git: change `app.json`, not the files in them. If you added a native package, or a change does not come through, delete the folder and build again.

For iOS you need a Mac with Apple silicon, Xcode and CocoaPods (tried with Xcode 27.2 and CocoaPods 1.17), and a simulator that is running:

```sh
bun run --cwd apps/mobile build:ios -derivedDataPath ios/DerivedData
xcrun simctl install booted apps/mobile/ios/DerivedData/Build/Products/Debug-iphonesimulator/Reslope.app
```

For Android you need JDK 17, with `JAVA_HOME` set to it, the Android SDK, with `ANDROID_HOME` set to it and its `platform-tools` on your `PATH`, and an emulator that is running. The last option builds for ARM64 only, which emulators on Apple silicon use. On an Intel or AMD computer write `x86_64`. Without the option you get every processor, which takes longer:

```sh
bun run --cwd apps/mobile build:android -PreactNativeArchitectures=arm64-v8a
adb install apps/mobile/android/app/build/outputs/apk/debug/app-debug.apk
adb reverse tcp:8081 tcp:8081
```

These are debug builds, which read their JavaScript from Expo's server. Start it, then open Reslope on the device:

```sh
bun run --cwd apps/mobile start
```

If a new Tailwind class has no effect, stop the server and start it with `--clear`. It can keep an old stylesheet.

## Open a screen in a sample state

In a development build a link opens a screen in one state of the approved prototype, with sample data and no server:

```text
dev.reslope.app:/state/first-typing
```

The names are the prototype's. An unknown name shows the list. The states are in [`src/samples/state.tsx`](src/samples/state.tsx), and a new screen adds its own there. Release builds contain none of this.

`comment-links` tries the rules for links in comments on the engine of the phone. Open it on both systems after an update of Expo or React Native: it has to say "0 wrong".

`shots` opens states on running devices, takes a light and a dark picture and writes one page per state, with the app beside the prototype at the same scale:

```sh
bun run --cwd apps/mobile shots --out <folder> --prototype <folder> --ios <command> --android <command> first-address first-typing
```

- `--out` is a folder outside the repository. `--prototype` holds the prototype's pictures, named like `first-typing-dark-ios.png`.
- `--ios` and `--android` are each an [`agent-device`](https://github.com/callstack/agent-device) command that is bound to one device. One of them is enough.
- The build has to be installed and Expo's server running. The devices are left in light mode.
- A state can name in `tap` a button to press before the picture, and what has to appear then. A menu needs that.
- `reader-artifact`, `reader-controls`, `reader-controls-over-dark`, `reader-official`, `reader-older`, `reader-versions`, `reader-deadlink` and `reader-dialog` show a page that `shots` itself serves. An Android emulator reaches it after `adb reverse tcp:47811 tcp:47811`.
- An iPhone simulator hides its keyboard while it has a hardware keyboard. The picture then has none either.

## Show a page that nobody vouches for

An artifact is somebody's page with their scripts. [`ArtifactView`](src/parts/artifact-view.tsx) is the only part that may show one. The page can load what its server gives it and move within its own folder, `/api/preview/<artifact>/`. It reaches no message to the app, no account, no stored data, no file and nothing of the phone, and it cannot leave. One with shared data is in a frame of [the app's own page](#an-artifact-with-shared-data). A web link that the person taps goes to the caller, one for each tap. The page chose it, so the caller opens it where the person sees the host. A link to a preview of the same server goes nowhere, because its address holds a key. The caller also hears why a page did not come, and which file of its folder a page offers [to save](#one-file-of-a-folder).

The address [ends after a while](../../docs/API.md#show-a-version-in-an-app). Give the view the renewed one with the same `page`: nothing loads again, and the page is kept to the new folder instead of the old one. Only the app can name that folder.

A copy that the phone keeps opens in the same view with `copy` in place of an address, and never has a way to the app. [`src/copy.ts`](src/copy.ts) checks all of it first, and one odd thing in it means that it does not open. Each opening gets a new name that no server can have, `https://<random>.invalid` on Android and `reslope-copy://<random>` on an iPhone. The phone itself answers for everything under it, only with the files of that one copy. On an iPhone a page in a frame that allows itself only `'self'` gets no scripts of the copy. As the main page it does. The copy of an artifact from an https server loads nothing over plain http, as its original. An iPhone needs a line more in the policy for that, which `src/copy.ts` adds. [Where copies come from](#a-copy-on-the-phone) is below.

[`react-native-webview`](https://github.com/react-native-webview/react-native-webview) alone does not hold a page back, so [`patches/`](../../patches) changes it in both systems' own code:

| | Without the patch | With it |
| --- | --- | --- |
| Messages | An iPhone offers the page and its frames a way to send the app messages, even if the app wants none | None from an artifact, whatever the properties say. What a script of the app comes to reaches the app if it is a text, and only what the app asks [about comments](#a-comment-on-a-place) and [about a file that the page offers](#one-file-of-a-folder) has such a script. Only the main frame of the app's own page can send them, and that page comes from the app as text. While pins are shown it also passes on where they are in an artifact with shared data. For that the artifact is told the places of the open discussions in its file, and it can keep what it learns about them |
| A script of the app | It runs beside the page's own, which can change it and hear it | An iPhone has one in every page and frame, [`page-place.ts`](../../packages/contracts/src/page-place.ts), which brings the page back to its place when the phone turns. It is always the same text, no page sees it, and it has no way to the app. Android gets none from the app: the server puts that text into its pages |
| Leaving | Android lets a page go if the app does not answer within 250 ms, and never asks about a form sent by POST | The main frame loads only its folder and only by GET, without asking the app, and nothing any more once the app has left the page. The app's own page loads once, and nothing takes its place |
| A renewed address | The page loads again from the start | Only the folder changes |
| Dialogs | A page can ask without end, also from behind another screen, and `alert`, `confirm` and `prompt` have no title on an iPhone | They say "Message from this artifact". After five in quick succession no more come, and none from a page behind another screen or a sheet, or from one that was left |
| Stored data | Android keeps what a page stored, for all pages of that server | Emptied before each new view loads, and service workers get no network |
| The color around it | An iPhone's own way to color the space behind the clock is switched off, and an Android page without a color is see-through | The system colors that space on an iPhone. Android lays no veil of its own behind the three buttons while a page is open. On both the app hears which color is at the edge of the page, from a look at the screen. On a turned phone the same look also gives the page's left and right side. The page is asked nothing |
| A kept copy | There is no way to show one with the headers that its server sent | Native code answers from the copy's folder with those headers. It looks a path up in the copy's list and opens nothing else. What is not there is a 404, and nothing under such a name reaches a network |
| Files, downloads, camera | A page can bring up a file picker, and Android downloads by itself | Refused. [One file of a folder](#one-file-of-a-folder) is loaded by the app, not by the web view |

A test fails if the installed version is not the patched one. For a new version, go through the patch line by line, then open the hostile page on both systems. It tries all of this and more, and taps where that takes a finger. An attempt counts as refused only if that was seen. The command fails if one got through or was not decided, or if something that an ordinary page needs does not work:

```sh
bun run --cwd apps/mobile hostile --ios <command>
bun run --cwd apps/mobile hostile --android <command> --runs 20
```

`<command>` is the same as for `shots` above, with a development build, Expo's server running and nobody signed in. An Android emulator also has to reach the page: `adb reverse` for ports 47811 and 4781. The attempts are in [`hostile.html`](scripts/hostile.html). A new way out that somebody finds belongs there first. `--pass <name>` runs one of the passes in [`hostile.mjs`](scripts/hostile.mjs). Those with `framed-` in front put the same page into the app's own one, as an artifact with shared data. `copy` and `copy-online` open it as a kept copy, with nobody at the server's address and with the server there. No server hears of a copy, so that page says on the screen how far it is. After it these two open a second copy, the same one again, a page of the server, the copy without its policy, and the copy once more. The one without a policy has to have an origin, which shows that the policy is what takes it away. Whether plain http loads is tried from the computer's own network address, so an iPhone's simulator needs the computer to be on one.

What Android's code answers for a part beyond a file's end does not reach the page. This test asks the code itself, with libraries that a build has fetched:

```sh
cd apps/mobile && KEPT_COPY_TEST=1 JAVA_HOME=<JDK 17> bun test --timeout 60000 --preload ./test/setup.mjs test/kept-copy.test.mts
```

The server sends each artifact with a policy that keeps it from storing anything. The last row counts if something on the way takes that out. On Android a page then loads only after everything that earlier pages stored is gone. A web view that cannot do that yet (it has no `DELETE_BROWSING_DATA`) only starts to empty its storage and keeps what a page put into its cache, so there a page could find something of an earlier one. The same goes for what another page stores while it is still open, so show one at a time. The app's own page around an artifact with shared data does not load at all in such a web view.

If the connection breaks off in the middle of a page, an iPhone shows it as far as it came and the app is not told. A dialog that is open there while the app shows another screen stays until it is answered ([issue 416](https://github.com/puroman/reslope/issues/416)).

An iPhone before iOS 18.4 has no way to refuse the file picker. There a page gets a file if the person taps and picks one.

## What the app asks of the phone

| System | Setting | Why |
| --- | --- | --- |
| Android | `INTERNET` | Requests to your server |
| Android | `DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION`, from AndroidX | Private to the app: other apps cannot send it messages |
| Android | No backup | The app's data stays out of the owner's Google account. A move to a new phone by cable leaves out its files and secrets too |
| Android | Cleartext allowed | See below |
| iPhone | Local network | The system asks the person when the app first opens a server on their own network |
| iPhone | App Transport Security open | See below |

This is what a release build has. A debug build also has `SYSTEM_ALERT_WINDOW` and `ACCESS_LOCAL_NETWORK`, both from React Native. A release build needs the second one too once it targets Android 17 ([#201](https://github.com/puroman/reslope/issues/201)).

`app.json` blocks what templates and libraries add beyond this, such as Face ID and fingerprints, which the secure store could use. A test reads the result from Expo's configuration. A library can still add a permission in the build itself, so look at a finished one after adding a native package:

```sh
$ANDROID_HOME/build-tools/<version>/aapt2 dump permissions <file>.apk
```

**Servers without encryption.** Both systems let the app use `http` everywhere, because nobody knows the address of your server beforehand. So the app decides: it refuses `http` until the person turns on "Allow unencrypted servers", and again when they turn it off. Only `http` to the phone itself, such as `localhost`, needs no yes, because it never leaves the phone. That is one check in [`src/request.ts`](src/request.ts), which every request goes through. Never send one from another file. A test looks for that.

## Sign in

The person approves the app in the system's browser, as [the page on signing in](../../docs/APP-SIGN-IN.md) describes. The steps, the tokens and the sessions are the work of [`packages/connections`](../../packages/connections/README.md). [`src/connections.ts`](src/connections.ts) connects it to the phone, with one of each part for the whole app.

- **The way back** is `dev.reslope.app:/signed-in`. It is no screen: [`+native-intent.ts`](src/app/+native-intent.ts) names the addresses that may open one from outside, and a new one belongs there. An attempt lives in memory, so after the app was closed the person starts again. The same goes for an approval in a browser tab that the person had left before.
- **Secrets** are in the phone's secure store and nowhere else, through [`src/secrets.ts`](src/secrets.ts): one entry for the tokens and one for the session of each connection. They stay on this phone and can be read from its first unlock on. An iPhone keeps them when the app is deleted, so a new installation deletes them first. It is one only if the app can put `installed.json` where no file is. Otherwise it deletes nothing, gives out no secret, and the next use tries again. Android deletes the secrets with the app, so there this step does nothing. A connection's secrets are written before the list names it. If the app ended in between, or while a new installation deleted the earlier ones, a later start deletes what is left, once it can read a list in which every connection has a valid id. With no list, or one that is damaged or of another version, this clean-up deletes nothing.
- **A request of an account** goes through `createArtifactClient({ baseUrl, fetch: fetchFor(id) })`, with `fetchFor` from [`src/accounts.ts`](src/accounts.ts). It fails with `offline` also when the person has switched off http, so a screen looks at that first.

## Several accounts

A library is one account on one server. [`src/accounts.ts`](src/accounts.ts) keeps the list and which one is on the screen, and `useData()` hands both to the screens.

- **The page of a library has a key** made of its account. Switching throws the page away, so nothing of the earlier account stays and a late answer has nowhere to go. Whatever you load for a library belongs below that key and goes through `fetchFor(id)`.
- **Another account on a server that is in the list** starts at the server's own choice of accounts, because the browser would take the one it knows. An account that is there already is opened, not added twice, and keeps its name. A new one is saved under the server's.
- **A sign-in that has ended** keeps its library in the list, and its page asks the person to sign in again to exactly that account. The app learns it at the start, once a day, when a library is opened and from every request of `fetchFor`. It is the same on a new phone, which has the list but not the secrets. No answer, or secrets that cannot be read now, never count as ended.
- **Signing out** takes the account off the phone, also without a connection. The one place that deletes what the phone has of an account is `forget` in [`src/accounts.ts`](src/accounts.ts): whatever a new screen keeps of one has to go there. If the server did not confirm the sign-out, the next page says that it may still list the phone. If the phone could not delete everything, the account stays in the list and the person can try again.
- **A list that cannot be read** is not an empty one. The app says so in place of the first screen.

## The library

The first page, **All artifacts**, includes unfiled work. Its order matches "All" in the browser, with pins above. In the app a **collection** is a folder on the server. The folder API and links stay the same.

- **[The sidebar](src/screens/sidebar.tsx)** opens over the library with a swipe or a tap on the current server icon. The menu next to the account lists every connection and offers the same **Add server** action as Settings. The [native drawer](modules/blur-drawer) belongs to [the stack](src/parts/drawer.tsx). Only the focused library can open it. Switching accounts keeps it open and replaces its contents. A pinned artifact has [its own icon](src/parts/pin-icon.tsx), which the server draws as a PNG and the phone keeps for that account, artifact and version, or the first letter of its title. The reader keeps its own gestures.
- **A collection pin** saves a shortcut on the phone for that account. The next successful list refreshes names and drops deleted collections. Signing out removes these shortcuts. Artifact pins come from the server. If the shelf is incomplete, the app asks for the other pages of pins without delaying the library.

- **Loading** is the work of [`createFeed`](src/screens/feed.ts), without anything of a screen in it: one request at a time, the next page when the end comes near, each artifact once. If a page does not come, the list stays and says so at that place. When the person comes back after five minutes, the list is loaded again, but only if they are at its top.
- **Every list** uses the same [`List`](src/screens/list.tsx): the whole library, the folders and the artifacts in one folder. It has what can happen to any of them: loading, nothing there, no answer, an end that does not come. The number beside a folder can be too high if somebody has taken away your access to an artifact in it.
- **The pile of a collection** shows its three newest artifacts. A server that names `collection-entries` sends those of all collections, 48 in one answer, and one that names only `mixed-feed` those of the collections that changed last. For the others, and with an older server, each card asks by itself.
- **Name and tags** of a collection are in its menu, in [`src/screens/collection-edit.tsx`](src/screens/collection-edit.tsx), if the server sends the tags of folders. Only what the person changed is sent.
- **A folder that is gone** shows nothing. The server answers with the whole library then, so the app compares the folder in the answer.
- **Pins** are in [`src/pins.ts`](src/pins.ts), for each account apart. A list shows the server's answer with the person's changes over it, so a change is there at once and goes away by itself if the server refuses. The page on top then says so, also if the person made the change on another one. A later answer replaces it.
- **Search** lies over the lists of the library page, in [`src/screens/search.tsx`](src/screens/search.tsx). On an iPhone the field is the system's own, on Android a text field with Material's measures, because the search bar of Compose does not say what a person types. Each word has a list of its own, so an answer never comes below another word. A server that names `library-search` finds artifacts, collections and templates in one list. An older one finds artifacts only.
- **What was opened and searched for last** is in one file for each account, through [`src/recents.ts`](src/recents.ts). It has no address of a server. Signing out deletes it.
- **The menu of a card** is [`HeldMenu`](src/parts/held-menu.tsx). It adds no host to a card: on an iPhone it is the router's link, on Android the menu is only made when somebody opens it. A screen reader gets its items as actions of the card.
- **What the server answers** becomes an `Artifact` in [`src/artifacts.ts`](src/artifacts.ts), and a screen sees nothing else of it. A slug that cannot be one is left out there.
- **A cover** comes through `fetchFor(id)` like everything else. The app looks at the first bytes and takes only PNG, JPEG and WebP. [`Cover`](src/parts/cover.tsx) is the only part that shows a picture, and gets no address of a server. Four load at a time, those on the screen first, and none for a card that has left it.
- **Pictures on the phone** lie in one folder for each account in the system's cache folder, through [`src/covers.ts`](src/covers.ts). Signing out deletes the folder. A picture that shows shared data stays in memory, as the server asks.
- **Neither system keeps an answer**, because its own cache is shared by all accounts and signing out does not clear it. `sender()` says so with every request.

## Inbox

[`Notifications`](src/screens/notifications.tsx) is the Inbox, and the only page with more than one account in it, so it has no key of an account.

- **One list for each account** is behind it, in [`createInbox`](src/screens/inbox.ts): each is a `createFeed` of its own and asks only its own server. The page shows them together, the newest first.
- **It ends where the shortest one ends.** An account that has more could still bring something newer than what the others have below that time. So only that account is asked for the next page.
- **An account that is signed out** takes its rows with it at once, and an answer that is still on its way is dropped.
- **An account without an answer** gets a line above the list, and so does one that has to sign in again or has an address without encryption. Only if none answers does the page say so itself. A slow server holds the others back for two seconds at most.
- **What the server says** becomes a `Notice` in [`src/notices.ts`](src/notices.ts). A row that cannot be read, or that the person may not open any more, is left out there. If a page has only such rows, the app looks at up to five more by itself.
- **A tap** opens [the message](src/screens/mail.tsx): all of its text, and its artifact as an attachment at the end. The cover is there only if the server sends one. This page belongs to one account, and closes when that is signed out.
- **"Open in artifact"** asks the server where the comment is, and only then opens the artifact, with the account of the message, whatever library is open. Nothing opens once the person has left the page or the app. If they may not open the discussion any more, now or later in the artifact, the app says so and the row goes.
- **It counts as read** when the message opens. If the server does not hear it, the row keeps its dot. In the artifact, [`createComments`](src/screens/comments.ts) loads the thread and its replies up to the comment, also after the app was away, and [`marked.ts`](src/screens/marked.ts) tells the list, which does not ask again. A comment that the person has begun in another version is left alone meanwhile.
- **Marking as read** without opening is a swipe to the right, the menu of a held row, or an action for a screen reader. "Mark all as read" tells each account the time of its newest unread row in the list, never "now": something newer can have come that the person has not seen. An account that did not hear it keeps its dots, and its line says so.
- **The button** in the header and the row in the sidebar have a dot while any account has something unread. [`useBell`](src/screens/bell.ts) asks each when the library comes to the front and then once a minute, and nothing while the app is away.
- **A discussion of a separate link** needs that link, which the app has not got. Its row has the sign for the browser and opens there.

## A new artifact

[`NewArtifact`](src/screens/new-artifact.tsx) publishes [a file from another app](#a-file-from-another-app). It asks for the title, the folder and who can open it. The sample states whose names begin with `share-` show it.

- **Private first:** each file and each server begins with "Private" and "No folder", and no earlier choice is remembered. The public list and a passcode are not on offer.
- **Only a server that works** can be chosen. If its sign-in ends meanwhile, the person chooses again, and no other one takes its place by itself.
- **Publish** is at the top on an iPhone and at the bottom on Android, above the keyboard. While it sends, it shows how much the server has. Only a file that goes in parts can say so, any other one says "Publishing…".
- **When it did not work,** the line under the title says why and what is there now. If nobody knows whether the file arrived, nothing can be changed before the next try: only the same request finds the first one. Others are let in last: if the folder or the access fails, the artifact is there and private, the line says so, and the next try does just the rest. If the server has not refused the access but its answer is lost, the line says that this is not clear, and never that only this person can open it.
- **Leaving** stops it. What was not whole stays unpublished, and an artifact that is already there stays private.
- **When it is there,** the artifact opens with the message "Published". Its button shares the link through the system, because the app has no access to the clipboard.

## An open artifact

A tap on any card opens [`ArtifactPage`](src/screens/artifact.tsx): the artifact below a bar in its own color, with Comments, Full screen and More. In full screen the bar makes way for one round button, which opens to everything else. The system's own way back works too.

- **The address** of the page is the work of [`createReading`](src/screens/reading.ts), without anything of a screen in it. Whoever has the address can open the artifact for half an hour, so it lives there in memory and nowhere else. The route has the artifact's name, title and version.
- **It is renewed** two minutes before it ends, and when the person comes back to the app after that. The page stays as it is. Each time they come back, the app also asks whether they may still open the artifact. If not, the page goes. Only [the server's own word](src/access.ts) counts for that: a "not found" of a firewall, a server in trouble or no network change nothing. If the whole session has ended meanwhile, the next link in the page leads to its first page, under a new session.
- **A page that is missing** is no artifact that is missing. When a link in a page leads nowhere, the app asks for a new address, and the answer says which of the two it is.
- **An artifact that asks for a passcode** is "not found" for the page's address too. So after each such answer, and only then, the app asks for the artifact itself, and only `main_passcode_required` opens [the page for the passcode](src/screens/passcode.tsx). Everything else stays "This artifact isn't here". Nobody who came with a share link is asked.
- **The passcode** is in that field and in one request, and nowhere else. [The requests](../../packages/connections/README.md) keep the server's proof in memory, for at most 12 hours. After that, with a new passcode or after a restart of the app, the same page asks again, also in place of an open artifact. The phone keeps no copy of such an artifact.
- **A newer version** that takes the place of the open one does not reload the page. It comes with the first link that fails.
- **Below the clock** the page starts on both systems. On an iPhone it scrolls away under the clock, and a page with `viewport-fit=cover` has the whole screen. Android's web view cannot do either, so there every page ends at the clock, and above the three buttons on a phone that has them.
- **Around the page** is its own color, not the app's. On a turned phone each side has the page's color at that side; if there are several, the one that covers most of it. The clock and Android's buttons are dark or light as that color needs it, whatever the phone has. Android 8 and 9 lay a veil of their own behind the three buttons. The app takes the color from the screen, so it follows while the person scrolls. On Android the page's own color beside a card counts, and a header over the whole width does too.
- **The controls** are in [`controls.tsx`](src/screens/controls.tsx). In full screen the button opens to Comments, Share and More, and More to a menu. A touch of the page puts them away and still reaches the page: the app hears of it on the view around the web view, and puts nothing into the page.
- **They are one group,** [`ReaderGroup`](src/parts/reader-group.tsx): one surface that changes its shape, from the button to the row and to the menu. The button stays where it is and turns into "×". The version and short news are in it too. Only the way back is apart, at the top left. It comes with the open group, and hears nothing for the first third of a second, because it can appear where the person has just tapped twice.
- **Where everything is** at each moment comes from [`group-shape.ts`](src/parts/group-shape.ts), from a few numbers between 0 and 1 that move like springs. Both run on the thread that draws, so a page that keeps the app busy does not stop a movement, and a tap in the middle of one turns it round. On an iPhone the glass is one view of SwiftUI that fills the surface: if SwiftUI changes the shape itself, it blurs the buttons away for that time. With "Reduce Motion" nothing moves and what is on the surface fades in.
- **The group can be dragged** along both sides in each of its shapes. Its place counts for every artifact. The app keeps the button's part of the height, so it is right on another screen too. The group opens to the middle and its menu to the larger half. It makes way for the way back, the keyboard and the comments, and is at its place again after that.
- **Which version it is** stands beside the button only if it is not the newest: "Official · v3" or "Older · v2". The app asks for the versions and for who can open the artifact once the page is there, and again when the address is renewed. [`versions.tsx`](src/screens/versions.tsx) has the words and the list.
- **Another version** takes the place of the page as soon as the server has said where it is, so if it does not, the page stays. Until then the page is covered as when it opens. It is no new screen: the way back leads out of the artifact. Links to the newest version are plain, and those to an older or the official one name it.
- **Who can open it** is a line in More. The server does not tell a reader who is invited, so no text says that nobody else can open it. If the server says nothing, there is no line.
- **With a screen reader** each touch only explores, so there the controls stay until the person goes back once. The next time leaves the artifact.
- **Readable over every page:** on an iPhone the glass is dark over a dark page and light over a light one, whatever the phone has. An iPhone only says which color is at the top. On Android the controls have a surface in the app's own color, with a line or a shadow where it ends.
- **A link to another artifact** of the same server, in a page or in a comment, opens over the open one with the same account, and the way back leads to the page with the link. [`artifactAt`](src/web-address.ts) decides that by the address alone: only `/s/<slug>`, with a `version` or without. Then the app asks the server for the title and the kind, while the page stays. If this person cannot read that artifact and version here, or no answer comes, the browser opens as for any other link. Nothing opens once the person has gone on to something else. A link to the version on the screen opens nothing.
- **Any other link** opens in the system's browser sheet over the app, which shows the host. That includes a share link, and one to a file, a comment or a place in an artifact.
- **A document** embeds the original PDF or the converted Office preview in the sandbox. Inline display depends on the web view. Use the original or an offline copy if it cannot display PDFs.
- **Every artifact opens here**, whatever the `uses` of its address name, and the browser opens only when a person taps "Open in browser". One that uses anything is in the app's own page, described below.
- **Without its live data** an artifact is a plain page, and a short message says that its data needs the browser. That happens if the server does not know the feature `preview-frame`, if its address is an IPv6 number, or if an Android phone's web view is older than version 133: it cannot tell the app's own page from a frame in it, or not say when its storage is empty (`WEB_MESSAGE_LISTENER` and `DELETE_BROWSING_DATA`). Web views that are kept up to date have both from Android 8 on. Android 7 gets no newer one than 119.
- **A document without pages**, because the server could not make them, can only be downloaded, and the web view takes no downloads. The app names it and offers the browser. It knows one by its kind together with `downloads`.
- **Quick to open:** on an emulator the page asks for its first file 0.1 seconds after the tap, or 0.3 the first time, when Android starts its web view. The emptying of what is stored takes less than 0.1 of that, because the server lets a page keep nothing.

Approving mobile sign-in leaves a one-year HttpOnly marker on that server in the system browser. It contains no credentials. On a phone, the reader tries to open the app once when the marker is present. Choose "Continue in browser" for that visit or "Turn off automatic opening" for this server in this browser. You can still tap "Open in the app" after turning automatic opening off or when the marker is absent. Choose "Turn on automatic opening" to resume on the next visit.

[Compare the reader and Add server screens](../../docs/images/mobile-open-links.png).

A page in the phone's browser can hand its artifact to the app: `dev.reslope.app:/open?url=<artifact>&account=<subject>`. Any site can make such a link, so the app trusts nothing in it.

- **The parser** is the desktop app's, in [`@reslope/connections/browser-link`](../../packages/connections/README.md#read-a-link-from-the-browser). The phone accepts HTTPS artifact pages and preserves the version, thread and message. Share, collection and edit links stay in the browser.
- **The account** is one of exactly that server. With several, the person chooses under "Open with", even when the link names an account.
- **A server that is not here yet** stands in the field of "Add server", and in full above it. Nothing is sent until the person continues with the server or chooses "Continue in browser". After the sign-in the artifact opens, and "Cancel" leads back to the page below.
- **An account that is signed out,** or whose address is not encrypted and not allowed, only leads to its library after a press. The link ends there, also if the session ends while the server is asked.
- **A link never covers work.** With a question, a sheet, the comments, a sign-in, a download or a file from another app before the person, it is dropped. After "Add server" too. Whatever has to be protected like that calls [`useBusy`](src/parts/busy.ts).
- **If the server refuses,** the artifact's page says so. The app never sends the person back to the browser.

### One file of a folder

On a page of an uploaded folder a link with `download` offers one of the folder's files. In the browser the server's own script tells the reader. In the app there are two ways, because only an artifact with something in its `uses` is in the app's own page:

- **In the app's own page** the same script tells that page, which passes on the path as the message `file`.
- **A page that is opened by itself** has nobody around it to tell. After each load the app puts a script of its own into it, [`page-files.ts`](src/page-files.ts). It does something only in a page of a folder from a server that can send one file. It keeps the address of the link that was tapped, and the app fetches that for a second after a tap, or twice a second while VoiceOver or TalkBack is on, which press without a touch. If the page stops the click on its way, the link does what it did before.

What comes of both is only a path. The app checks it with the same `savedFile` as the server's script, takes one for each tap, and asks the person with the file's name. The size is not known before. [`one-file.ts`](src/one-file.ts) then loads it with the account's own session from its own server, for the artifact and the version that the app has open. It follows no redirect. A server that does not know `file` sends the whole version instead, so the answer counts only if it says that it is this one file. The end is that of [every other file](#an-artifact-with-shared-data): `saves.ts` and the system's own sheet.

More than 50 MB ends it, and so do 30 seconds without a byte, "Cancel", another version, another screen and signing out. A copy on the phone offers no file.

## A copy on the phone

[`keepOffline`](src/copying.ts) keeps one version of an artifact on the phone, whole or not at all.

- **Pinned artifacts** get a background copy after the account has a complete list of pins. A sidebar tap opens a matching copy in the same restricted viewer while the live page loads. Touching the copy keeps it open. An automatic copy is separate from a version chosen with **Keep offline**. Both count toward the storage limit. Manual saves take priority and can displace automatic copies. Unpinning only removes the automatic copy.
- **Loading.** The app takes the list of files from the server and asks for each at the preview's address, without the account. If the version changes meanwhile, or one file does not come, nothing is kept and the earlier copy stays. What the server shows to nobody is left out, such as some files of a package. Each artifact can have one manual save and one background save in progress.
- **On the disk** each copy is a folder of its own, `copies/<account>/<copy>`, through [`src/copies.ts`](src/copies.ts). It is made elsewhere and moved there in one step. To delete it, the app first moves it out and then deletes it. The next start clears what is left of both. All copies together have at most what the person allows in Settings, 1 GB at first, and 200 MB of the phone stay free.
- **In the reader** the menu has "Keep offline" and "Remove offline copy". After half a second a message says how much has come, with a way to stop it. It goes on while the person leaves the artifact, and ends with the app.
- **On a card** of the library, a folder or the search the menu has the same two, through [`useKeeping`](src/screens/keeping.tsx). It keeps the version that a tap on the card opens. The app does not know there whether a document has a PDF, so without one it says that it couldn't keep it. A kept one has a mark in the large and the two-column layout, and a screen reader hears it in every list.
- **Of a document** the copy has one file, the PDF that the server shows: the original, or the one that it made of a Word file or slides. A copy is a document only if the name and the type of its first file both say PDF and nothing is beside it. Anything else that claims to be one does not open. It opens in the same locked web view as every copy:
  - **An iPhone's** web view shows a PDF by itself. On iOS 27 its process for web pages reads the file, not the app's. No script in it runs, and its forms cannot be filled in.
  - **Android's** cannot. There [`PdfPages.kt`](../../patches), in the patch of the web view, makes a page of pictures, each drawn when it comes near the screen. It runs as an isolated process: no network, none of the app's files, only the one file it is handed. Every document gets a new one, also if two are open; before Android 10 two that are open share one. [`plugins/pdf-process.cjs`](plugins/pdf-process.cjs) keeps the rest of the app out of it. The page has rules of its own, under which nothing but these pictures loads. A document of more than 10,000 pages does not open, a picture has at most 12 million points, and the process ends itself when it uses more than 800 MB.
  - **A file that cannot be shown** ends at most that process, and the app says that the file can't be shown. The process also ends when one answer takes more than 20 seconds, which a document of many thousand pages can need on a slow phone. If a single page ends the process, the pages around it can stay empty until the document is opened again. An iPhone shows an empty page for a damaged file.
  - **Links** to `http` and `https` addresses go through `onLink` as in every artifact, and all others do nothing. A link to another place in the document works on an iPhone only, because Android does not report those. Before Android 15 it reports no web links either.
  - **A screen reader** hears the text on an iPhone. On Android it hears "Page 3 of 12", and from Android 15 on also the page's text.
- **It opens** when the server gives no page: without a network, or if the server is in trouble. It never opens when the server says that there is no such artifact for this person. The button then says "Offline" and the version, and what needs the server is there but does nothing. The app asks the server again each minute and when the person comes back. It then offers the server's page, and the copy stays until they take it.
- **The library** shows the copies of its account, with version and size, while its list does not come. That works after a start without a network too: who is signed in and what is kept are both read from the phone. A tap opens the copy at once and asks the server after that. A pull asks for the list again. The app does not know whether the phone or the server is the reason, so it only says that the server can't be reached.
- **The page "Offline"**, in the menu at the top, has the copies of every account that is signed in. A row that is removed there can come back without a network: the phone deletes the copy only when the message with "Undo" is over, or when the person leaves the page or the app. "Update" stands beside a copy if the server has named another version since the app began. That comes with the question whether the person may still open it.
- **An iPhone's backup** leaves the copies out. For that the app has a small module of its own, [`modules/backup`](modules/backup), which marks the two folders before the first file is in them. If the phone cannot do that, nothing is kept. Android makes no backup of the app.
- **Whose it is.** A copy names the person by the server's id. If somebody else signs in to that library, the copies of the earlier person go before anything is shown.
- **What deletes copies.** Signing out, before the server is asked. A sign-in that the server refuses to renew (`invalid_grant`), also if nobody waits for that answer any more. An artifact that the person may not open any more: the app asks when it comes to the front, and after a yes not again for an hour. An account that is not in the list, if every row of the list is valid. Anything less certain deletes nothing.
- **If a copy cannot be deleted**, no record is kept of that. The app asks the server about it again the next time, and after an ended sign-in only the same person can get back in to see it.

## An artifact with shared data

An artifact speaks to the page around it when it uses shared data or asks who is looking. In the browser that is the reader. For the app there is a page of its own, and the app's side of it. [`ArtifactView`](src/parts/artifact-view.tsx) puts them together if it gets `shared`.

- **The page** is in [`frame/`](frame). It holds the artifact in a frame that can reach nothing of it, and answers it with [`packages/artifact-host`](../../packages/artifact-host), as the web's reader does. After a change there or in the package run `bun run --cwd apps/mobile frame`, which writes `src/artifact-page.ts`. A test says when that was forgotten.
- **The app** is in [`artifact-bridge.ts`](src/artifact-bridge.ts). The artifact's code could make the page say anything, so the app trusts nothing from it. Server, account, artifact and version are fixed when the artifact opens. A message names one of a few operations with its arguments, and one with anything more in it is refused. The app then writes the request itself.
- **It is always a new one:** each load of the page needs a new bridge with a new one-time value. Close the bridge when the page goes, the person signs out or another version comes.
- **Whether it came:** the system only knows about the app's page, so the artifact counts as shown when it gives its first sign. If its frame has loaded without one, or if nothing comes in 20 seconds, the app asks for the address again and shows what the server says.
- **Where it can move:** to addresses of previews on its server, as in the web's reader, and nowhere else. The app answers only for the artifact that was opened, so another one that loads there gets nothing. A link that opens another app does nothing, as in every artifact.
- **When something else takes its place:** each page of the artifact says that it begins. If the frame has loaded without that word, the page tells the app, and also whether its policy refused a move. On Android an error has then taken the artifact's place, so the app says that the page isn't here and offers the first one. An iPhone leaves the artifact where it is. A dead link looks like a plain file, such as a picture, so there the patched web view tells the status of the answer, or on Android that there was none. A plain file stays on the screen, below the clock and in the colors that the system gives it.
- **Connectors** run from the page as in the browser, and it hears why one did not. A run may take the five minutes that the page's host allows, because neither system ends the app's requests sooner.
- **Comments:** the page can ask for a new comment about a place in it. The app opens the comments only after a tap in the artifact, one time for each tap, and shows the place above the field, with its file if the artifact opens with another one. The person writes and sends. The page hears whether the comments opened, and nothing else. A tap counts for five seconds here, because the server is asked first, and for one second with a link.
- **Files:** the page can ask to save a file of at most 10 MB. This too needs a tap, and one tap pays for a comment or a file, never both. The app asks the person with the file's name and size, and only then takes the bytes, in parts of 192 KB. It counts them itself: a part that is not the next one, or a byte more than the person agreed to, ends it, and so do 20 seconds without a part. The file lies in the system's cache folder, through [`src/saves.ts`](src/saves.ts), until the system's own sheet is done with it. An iPhone has "Save to Files" in its share sheet. Android's sheet offers only other apps, so there `expo-intent-launcher` has the system ask for a place. It needs a line of [`patches/`](../../patches) to tell which place that is, so `package.json` has it built from its source. If the person opens something else before the file is complete, the sheet stays away and the app says that nothing was saved. The app never opens the file.
- **Publishing:** the page can publish the artifact's next version, as in the browser: the server lets only people who may edit do it, from the newest version and with the rights that the artifact had. It needs no tap there and none here. One at a time, with at most 10 MB of text; every other message stays short. The page on the screen stays. The app asks for the versions again, also after an error, as the server may have it all the same, and the round button then says "Older".
- **Too long:** an answer of more than 8 MB counts as none.

## A comment on a place

A person can choose a part of the page for a new comment. The server puts its script for comments into every page of an artifact, and [`page-comments.ts`](src/page-comments.ts) asks that script, with the same [`createPreview`](../../packages/ui/comments/core/preview.ts) as the web's reader.

- **Around shared data** the app's own page passes the words on, only while there is a question or pins are shown.
- **Pins** need the places of up to 300 open discussions in the file on the screen, and of what the person has begun to write there. While they are shown, the page is told these, each with a random id: a part of the page and the page's own words there, never a comment, a name, an address or an id of the server. The web's reader tells it the same. An artifact with shared data can keep what it learns about these places, as it can in the browser. A page can also say that it is another file of the artifact and hear the places there.
- **What a page says about its pins** can be made up. It can put them at a wrong place or hide them, but not change what they say or open. Only the ids that the app gave count, each once, with numbers that fit the same schema as on the web. From a frame they come at most ten times a second, each time only the last word of each kind and up to 64 KB long. Each word names the turn it answers, so a late one does not reach the next question. The artifact's own way to the comments still works meanwhile. When the pins go, the page gets an empty list and is not heard any more. The next page of an artifact in a frame is asked after 0.3 seconds, however often it says that it begins. One that never answers has no pins, and is asked again once a second while the controls are open.
- **A page that is opened by itself** has no way to the app and gets none. The script talks to the window around its page, which is then the page itself. For as long as there is a question, a script of the app keeps what it says in the page, and the app fetches that ten times a second. When the question ends, nothing of this is left there.
- **The page can imitate every word,** so a place counts only while the person chooses one and has just tapped, with a path that a file of the artifact can have. VoiceOver and TalkBack press without a touch, so while one of them is on no tap is asked for. What comes is limited in size before it leaves the page, and then has to fit the same schema as on the web. The person sees it above the field, a screen reader says it with the field, and nothing is sent without their tap on the arrow. The page learns neither the artifact's id, nor its version, nor who reads it.
- **It ends** with a choice, "Whole page", the cross, both ways back, the app in the background, another page or version and a page that stops. What comes later is not heard. If the script never answers, the app says that no place can be chosen here.
- **Going to the place of a comment** is the other question to the same script, and needs no tap in the page. The comments stay open until the page has answered, so a place that is gone is said where the person looks. The script scrolls, and takes the mark away after a moment, which ends the question. A place in another file of the artifact is named and not opened. In another version a place is looked for only by its words.

## Pictures in a comment

- **Choosing:** [`pictures.ts`](src/pictures.ts) asks [`modules/photo-picker`](modules/photo-picker) for the system's own list of photos. That runs outside the app, so the app needs no permission. An app built without the module has no button.
- **Drawn anew:** the module writes only the pixels of a photo into a new file, upright, before anything leaves the phone. A PNG of at most 5 MB stays one, and everything else becomes a JPEG. A photo over 16 megapixels or 8192 pixels on a side is halved until it fits, because a server takes no larger one.
- **The files** lie in one folder for each account in the cache folder. One goes when its comment is sent, when the person takes it away or when the artifact is left. Signing out deletes the folder, and each start deletes all of them. Until then the field shows the picture from there and asks no server for it.
- **Sending waits** for the pictures. [`comments.ts`](src/screens/comments.ts) sends once, when the last one is there, and not at all while one has failed or is gone from the server.
- **The sample states** whose names begin with `comments-pictures` show the row in the field. They need no module.

This test draws photos with a place, a camera and a turn in them and reads what the iPhone's code makes of them. It also asks both systems' code for the size. It needs Xcode, and libraries that an Android build has fetched:

```sh
cd apps/mobile && PHOTO_PICKER_TEST=1 JAVA_HOME=<JDK 17> bun test --timeout 60000 --preload ./test/setup.mjs test/photo-picker.test.mts
```

## A file from another app

Other apps can hand Reslope one page, PDF, Office file or archive. [`plugins/share.cjs`](plugins/share.cjs) puts it into the share sheets of both systems.

- **Android:** [`modules/shared-file`](modules/shared-file) opens only a stream of another app. Any app can start this one directly, past the list of types. With the address of a file, or of a provider of ours, it could otherwise bring the app's own files onto the screen, ready to be published. Expo's module has no such check and also asks the network for an address, so Android is built without it. Other apps start [`ShareActivity`](modules/shared-file/android/src/main/java/dev/reslope/sharedfile/ShareActivity.kt), a small entry without a screen, and it passes the file on in memory. Android would keep it for the app itself and offer it again days later, from the list of recent apps. A file sent straight to the app is ignored. From Android 15 on, the system also refuses an address that the other app itself may not read.
- **iPhone:** Expo's share extension puts the file into a folder of the app group `group.dev.reslope.app` and opens the app. [`patches/`](../../patches) has it take an HTML file for a file and not for a text, open the app also when it could read nothing, refuse a link or a folder in place of a file, and name itself Reslope. The copy of a link would lead to one of our own files. The extension cannot read the secrets: they are in the app's own keychain group, and [`src/secrets.ts`](src/secrets.ts) must never name another. A signed build needs the group and an identifier for `dev.reslope.app.share` in the Apple account, and a profile for each of the two programs. With your own Apple team, change `bundleIdentifier` in `app.json`: the group and the second identifier get their names from it, and your account needs both. The extension has [its own list of reasons](plugins/share-extension/PrivacyInfo.xcprivacy) for what Apple asks about; look for it in the `.appex` of a finished build. The iPhone's Files app hands over a RAR archive without its name, so Reslope is not offered for one there.
- **[`src/shares.ts`](src/shares.ts)** copies the file into the system's cache folder under a name of ours, and keeps one at a time. The newest counts, also if the app of an older one answers late. Deleting the copy ends its reading, even while the other app sends nothing. The name is only a text: without folders, control characters and signs that turn the writing direction. Its ending says what the file is, as on the server. Nothing looks into the file. A page or a document can have 50 MB, because it goes in one request that is in memory as a whole. An archive goes in parts, and the server decides. If fewer bytes arrive than the other app said, or none, the file is refused, because half a file would be published as a whole one. If the other app says no size and stops early, nobody can tell.
- **[`src/sending.ts`](src/sending.ts)** gives the shared upload code a file whose parts are read from disk only when they are sent. It also writes the form for it, because Expo's own turns "Käse.pdf" into "K%C3%A4se.pdf", and the server would keep that.
- **[`src/publishing.ts`](src/publishing.ts)** publishes a file with the web's own upload code, [`packages/ui/upload/core`](../../packages/ui/upload/core). The artifact is **private until it is whole**: only then it goes into the folder, and last others are let in. If one of these two steps fails, it stays as private as it is and the outcome says which one, or that the access is not clear because no refusal has come. A server that does not know the feature `start-private` gets nothing, because it would ignore the wish.
- **[`useFromOtherApps()`](src/screens/from-other-apps.tsx)** opens the page for a file. The library's page calls it, so a file that comes before anyone has signed in waits for that. While one file is being sent, the next one waits too. Cancel leads to the library on an iPhone and back to the other app on Android.
- **An answer that is lost** makes no second artifact, also if the app is closed before the person tries again: the phone keeps the key of each upload for a day, through [`src/kept-texts.ts`](src/kept-texts.ts), and signing out deletes it. For an archive it stays until the server has unpacked it.

## How it fits the repository

- **Data** reaches a screen only through [`useData()`](src/data.ts). The app fills it from the person's servers, a sample state from memory.

- **Requests** go through [`sender()`](src/request.ts): no cookies of the phone, no redirects, nothing outside the one server.
- **What the app keeps** is one JSON file each for the servers and the settings, through [`src/files.ts`](src/files.ts). A secret never goes there.
- **Comments that were not sent yet** are in one file for each account, through [`src/drafts.ts`](src/drafts.ts) and [`src/kept-texts.ts`](src/kept-texts.ts), for a week at most and in the browser's format. The phone's backup can hold them. Signing out deletes the file, and nothing written later brings it back.
- **Colors, sizes and shadows** come from [`native.css`](../../packages/ui/design/native.css), which `bun scripts/design/tokens.mjs` writes together with the web's tokens. A color, a type step or a corner that is typed in stops `bun run lint`, in classes, styles and the systems' own parts: take one from there, or add it in [`palette.mjs`](../../scripts/design/palette.mjs). [`src/theme.ts`](src/theme.ts) gives them to code that takes no class. [Uniwind](https://docs.uniwind.dev) turns Tailwind classes into native styles. Light and dark follow the phone unless the person chooses one in Settings: [`src/settings.ts`](src/settings.ts) then sets it for the whole app before the first page, also for what the systems draw. Android hears it from [`modules/night-mode`](modules/night-mode) too: else a phone that turns from one side straight to the other brings its own light or dark back. Before Android 12 it still does.
- **System parts** of a page, such as the header, groups of rows, icons, alerts, menus, sheets, short messages and the controls over an artifact, are in [`src/parts`](src/parts). Each has one set of properties for both systems. A part that needs its own Android version has it beside it in `.android.tsx`. A new icon is one line in [`icons.ts`](src/parts/icons.ts), with its name on each system.
- **Shared code** such as [`packages/connections`](../../packages/connections) is read from its TypeScript source, without a build step.
- **Text** goes through `t("English")` from [`src/i18n.ts`](src/i18n.ts), the same translator as on the web.
- **Licenses** of everything in the app are in [`src/licenses`](src/licenses), one list for each system. [`scripts/licenses.mjs`](scripts/licenses.mjs) makes them from the release bundles, the linked packages and the lists of Gradle and CocoaPods; do not edit them. After a change of packages run `bun run --cwd apps/mobile licenses`. If native code changed, make both native builds first and add `--native`. Do that after each update of Expo or React Native: the test sees new versions of packages, but not a change that only Gradle, CocoaPods or a library file brings. The script stops where a text is missing and says what to do.
- **Versions** of React Native and its libraries are the ones Expo names for its SDK, not the newest on npm. `bun run --cwd apps/mobile expo install --check` compares them.

## Checks

```sh
bun run --cwd apps/mobile typecheck
bun run --cwd apps/mobile test
bun run lint
```

The tests draw a screen with React Native's web version, so they check what it says and does, not how it looks on a phone. The theme test compiles the real stylesheet for both systems. The release test bundles the app for both and fails if it finds sample data or a part that is not in the list of licenses, which takes about 20 seconds.
