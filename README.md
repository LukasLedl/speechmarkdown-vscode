# Speech Markdown

This extension supports snippets, hover-over, and syntax highlighting of Speech Markdown. Speech Markdown is a text-to-speech formatting language for content authors, designers, and developers. It converts SpeechMarkdown to SSML while handling inconsistencies across a variety of voice assistants and SSML-to-voice engines.

[Speech Markdown](https://speechmarkdown.org)

## Features

- [Speech Markdown](#speech-markdown)
  - [Features](#features)
  - [Text-to-Speech (TTS) Features](#text-to-speech-tts-features)
    - [Voice Profiles](#voice-profiles)
    - [Writing and Speaking with Eye Tracking](#writing-and-speaking-with-eye-tracking)
      - [Quick Start (Eye Tracking)](#quick-start-eye-tracking)
      - [Dwell Selection with the Gaze Bridge](#dwell-selection-with-the-gaze-bridge)
    - [Example Files](#example-files)
    - [Speech Markdown Preview](#speech-markdown-preview)
    - [Speech Markdown Playback](#speech-markdown-playback)
    - [IntelliSense](#intellisense)
    - [Syntax Highlighting](#syntax-highlighting)
    - [Hover Over](#hover-over)
    - [Snippets](#snippets)
      - [Text Selection](#text-selection)
      - [Insert Snippet](#insert-snippet)
      - [Enable Intellisense in TypeScript and JavaScript](#enable-intellisense-in-typescript-and-javascript)
  - [Commands \& Hotkeys](#commands--hotkeys)
  - [Configuration](#configuration)
    - [Provider Credentials \& Options](#provider-credentials--options)
    - [Output](#output)
    - [How to Configure Settings](#how-to-configure-settings)
  - [Development \& Running](#development--running)
    - [Prerequisites](#prerequisites)
    - [Build and Run the Extension Locally](#build-and-run-the-extension-locally)
    - [Package and Install as VSIX](#package-and-install-as-vsix)
    - [Demo: Running the Extension](#demo-running-the-extension)
    - [Running Commandline Tests](#running-commandline-tests)
      - [Run tests](#run-tests)
  - [Accessibility](#accessibility)

## Text-to-Speech (TTS) Features

- **Multi-Provider TTS Support:**
  - Amazon Polly, ElevenLabs (including audiotags e.g. ```[sarcastically]```, see [examples/elevenlabs_v3-model-audiotags.smd](examples/elevenlabs_v3-model-audiotags.smd)), OpenAI, Azure, SherpaOnnx, Google, PlayHT, IBM Watson, WitAI, SAPI (Windows), eSpeak NG, eSpeak NG WASM
- **Voice Selection:**
  - List and select available voices for the chosen provider. The selected voice is saved as a [voice profile](#voice-profiles) and kept across restarts.
- **Provider Selection:**
  - Easily switch between TTS providers via a quick pick menu or status bar button. Choosing a provider continues with its voice list.
- **Status Bar Integration:**
  - Quick access buttons for speaking text and selecting TTS provider.
  - Quick access button for listing and selecting available voices.
- **Output Directory:**
  - Configure where generated audio files are saved.
- **Keyboard Accessibility:**
  - All major TTS features are accessible via keyboard shortcuts.

![TTS Provider & Voice Selection + Speak Demo](TTS_speakprovidergif.gif)

### Voice Profiles

A voice profile is a provider plus one of its voices, e.g. *Katja (Windows SAPI)* or *Rachel (ElevenLabs)*. All TTS features share the same profiles and the same active voice: the status bar, **Speak Text**, the diagnostics and the [eye tracking panel](#writing-and-speaking-with-eye-tracking).

- **Add or remove voices:** `Speech Markdown: Add Voice` / `Remove Voice`, or **Select TTS Provider and Voice** in the status bar. Profiles are stored in `speechmarkdown.voiceProfiles`.
- **All js-tts-wrapper engines:** ElevenLabs, Windows SAPI, Wit.ai, Azure, Amazon Polly, Google Cloud, IBM Watson, OpenAI, PlayHT and the other engines of [js-tts-wrapper](https://github.com/willwade/js-tts-wrapper). The provider list shows which ones still need credentials.
- **Credentials** are stored in VS Code's SecretStorage, not in `settings.json`: `Speech Markdown: Set Credentials for Provider (Caregiver)`, or import a JSON file once with `Import Credentials from File` (see [data/eyeTracking/keys.example.json](data/eyeTracking/keys.example.json), delete the file afterwards). The existing `speechmarkdown.<provider>.*` settings still work as a fallback. To replace a wrong key, run the command again, use the **🔑 Credentials** button on the *Voice & Export* page of the panel, or click *Change credentials* in the error message that appears when a provider rejects the key.
- **Tags per provider:** Speech Markdown is converted to SSML for providers that understand SSML. For ElevenLabs it is converted by speechmarkdown-js (`platform: "elevenlabs"`), whisper becomes `[whispers]`. For providers without SSML, tags are removed before speaking.
- **Pauses work with every voice**, in both notations: `[12s]`, `[500ms]`, `[break:"strong"]` and the ElevenLabs tags `[short pause]`, `[pause]`, `[long pause]`. For SSML providers the ElevenLabs tags become `[break:"medium"]`, `[break:"strong"]` and `[break:"x-strong"]` (about 0.5 / 0.8 / 1.2 s, the values speechmarkdown-js uses for ElevenLabs). For ElevenLabs `eleven_v3`, which has no `<break>`, Speech Markdown pauses become the matching pause tag; for the v2 models pause tags become `<break time="…"/>` (pauses over 3 s are split).
- **Windows SAPI:** the SSML gets the language of the voice (js-tts-wrapper always sends `xml:lang="en"`, so German voices would read with English pronunciation). This also covers voices that VoiceGarden registers as `en-US`.
- **Cache and quotas:** generated audio is cached, so repeating a sentence costs nothing. Cloud providers count characters per month (`speechmarkdown.quotas`, defaults: Azure 500,000, ElevenLabs 10,000). Local providers are never counted.

### Writing and Speaking with Eye Tracking

For people who write and speak with an eye tracker (e.g. Tobii with Windows Eye Control) or another pointing device. Open the **Eye Tracking** panel (`Speech Markdown – Eye Tracking: Open Eye Tracking Panel`). It sits in the panel area because the keyboard needs the width. Every button returns the focus to the editor, so the Windows on-screen keyboard can be used at any time as well.

- **Write:** large QWERTZ keyboard with automatic capitalization, six word suggestions and a ★ story bar with names and nouns that occur repeatedly in the current text. The prediction learns from what you write and from text files (`Import Text File into Lexicon`).
- **Ghost text:** word, phrase and speaker suggestions as grey text directly in the editor, accepted with Tab (`speechmarkdown.eyeTracking.inlineSuggestions`).
- **Phrases:** frequent sentences as large buttons.
- **Voice & Export:** switch the voice with one click (the current sentence is spoken immediately), compare two voices A/B, see the quotas, export the whole document as MP3.
- **Tags:** select words in a word strip and apply pauses, emphasis, rate, pitch, volume or ElevenLabs emotions without typing brackets. Tags that the active voice ignores are greyed out.
- **Play:** sentence, paragraph or the whole document. Lines like `@Anna: Hello` switch the speaker (`speechmarkdown.eyeTracking.speakers` maps names to voice profiles).
- **Rest:** one button locks the panel so that looking at it triggers nothing.
- **Statistics:** keystroke saving rate (KSR) of the prediction, `Show Input Statistics (KSR)`.
- **Dwell selection (optional):** with a Tobii eye tracker, buttons trigger when the gaze rests on them (default 0.8 s), without a click per key. See [Dwell Selection with the Gaze Bridge](#dwell-selection-with-the-gaze-bridge).

The UI is available in English and German. Word list and phrases are German for now.

#### Quick Start (Eye Tracking)

1. **Install** the extension, see [Package and Install as VSIX](#package-and-install-as-vsix) (or press `F5` to try it in a development window).
2. **Open the panel:** command `Speech Markdown – Eye Tracking: Open Eye Tracking Panel`. It opens in the bottom panel area; drag it larger if the keys are small.
3. **Add a voice:** *Voice & Export* page → **＋ Voice** (or command `Speech Markdown: Add Voice`). Choose a provider, enter the credentials when asked and pick a voice. Windows SAPI needs no credentials, so it is a good first test.
4. **Write and listen:** open or create a text document (**New** in the panel), type with the on-screen keyboard and press **▶ Sentence**.
5. **Optional, dwell selection:** requires Windows and a Tobii eye tracker with the Tobii software installed. Run `Toggle Dwell Selection (Gaze Bridge)`, then click once into the panel so the gaze can be aligned. For fewer slips onto neighbouring keys, try `Toggle Keyboard Layout (Standard / Spaced)`.

Wrong or expired key? Use **🔑 Credentials** on the *Voice & Export* page or the *Change credentials* button in the error message.

#### Dwell Selection with the Gaze Bridge

Windows Eye Control does not pass the gaze to other applications: every key in the panel needs a two-step selection (*Left click* on the launchpad, then the key). With dwell selection the panel knows the gaze itself:

- `bridge/gazeBridge.ps1` reads gaze points through the **Tobii Stream Engine** (`tobii_stream_engine.dll`, installed with the Tobii software, 32 bit) and runs in the 32-bit Windows PowerShell. It works alongside Windows Eye Control.
- The extension starts it while the panel is visible and `speechmarkdown.eyeTracking.dwell.enabled` is on (command *Toggle Dwell Selection (Gaze Bridge)*), and forwards the gaze to the panel only while VS Code is in the foreground.
- Click once anywhere in the panel so it can align the gaze with its position on the screen. Resting the gaze on a button fills a bar; when it is full, the button triggers. Short slips (blinks, jitter up to 0.2 s) are tolerated, and a key triggers again only after the gaze has left it. In rest mode only *Continue* reacts.
- **Secondary function by closing the left eye:** if only the right eye was open during the last 0.3 s before a button triggers, letters are typed in upper case and ⌫ deletes the whole word. The progress bar turns orange. If the eye was closed just before the end, the button waits up to 0.3 s. The tracker reports each eye separately (Stream Engine *gaze origin*); in a test with a Tobii Eye Tracker 4C, a closed left eye was detected in 98–100 % of the samples. Can be turned off with `dwell.winkAlternative`.
- Settings: `dwell.time` (ms), `dwell.showGazePoint`, `dwell.dllDirectory`.
- **Spaced layout** (`speechmarkdown.eyeTracking.layout: spaced`, command *Toggle Keyboard Layout*): larger gaps between keys (a third of the key height) so the gaze slips less often onto a neighbouring key. Shift and delete-word keys are left out (both via the left eye), the story bar is hidden and the status line moves next to *Rest*.
- Gaze data is used live only and never stored, as required by the Tobii terms. Audio triggered by dwell may be blocked by the browser in the panel; it is then played by the extension instead.

### Example Files

See the [examples](examples) folder for many examples of what you can do.

### Speech Markdown Preview

Speech Markdown outputs platform-compatible Speech Synthesis Markup Language (SSML). Selecting Speech Markdown in an editor, right-clicking and selecting the "Speech Markdown to SSML" menu option provides SSML output for all supported platforms. At the time of this release (v0.0.8) this includes:

- Amazon Alexa
- Amazon Polly
- Amazon Polly Neural
- Microsoft Azure
- Samsung Bixby
- Google Assistant
- Plain Text

The resulting SSML is displayed in the Speech Markdown output channel.

<img src="https://raw.githubusercontent.com/speechmarkdown/speechmarkdown-vscode/master/images/markdownpref.gif" width="75%" alt="Speech Markdown Preview"/>

By default, the starting and ending speak tags are included in the output. This can be disabled in Settings -> Extensions -> SpeechMarkdown -> Include Speak Tags. Here are the current configuration options:

<img src="https://raw.githubusercontent.com/speechmarkdown/speechmarkdown-vscode/master/images/config01.png" width="75%" alt="Configuration"/>

### Speech Markdown Playback

Play SSML generated from Speech Markdown. Highlight and select Speech Markdown in the editor, right-click for a context menu and select either:

- Speak Selected SSML (Amazon Polly)
- Speak Selected SSML (Amazon Neural)

**New:**
- Use the status bar button or `Ctrl+Alt+P` to select a TTS provider.
- Use the status bar button or `Ctrl+Alt+L` to list and select voices for the current provider.
- Use `Ctrl+Alt+S` to speak selected text or the entire document with the chosen provider and voice.
- Output audio files are saved to a configurable directory (see Configuration section).

[Watch TTS Provider & Voice Selection + Speak Demo](TTS_speakprovidergif.gif)

This will invoke the Amazon Polly API and play the generated MP3 file from your system's default MP3 player. In order to authenticate, you need an AWS account and your credentials:

<img src="https://raw.githubusercontent.com/speechmarkdown/speechmarkdown-vscode/master/images/awsconfig.png" width="75%" alt="AWS Configuration"/>

### IntelliSense

As of version 0.0.6, IntelliSense is supported in strings. By default, Visual Studio Code does not support IntelliSense in strings. In order to enable it, please see section [Enable Intellisense in TypeScript and JavaScript](#enable-intellisense-in-typescript-and-javascript). 

<img src="https://raw.githubusercontent.com/speechmarkdown/speechmarkdown-vscode/master/images/intellisense01.gif" width="60%" alt="Syntax highlighting example"/>

Typing any of the following and using ctrl+space will trigger suggestions:

- #[
- (sometext)[
- [
- ; (when used within the brackets of the samples above)

### Syntax Highlighting

Syntax highlighting is supported in JSON, JavaScript, and TypeScript. Any Speech Markdown tags will be highligted within string literals.

<img src="https://raw.githubusercontent.com/speechmarkdown/speechmarkdown-vscode/master/images/syntaxhighlights.png" width="60%" alt="Syntax highlighting example"/>

Languages that support Speech Markdown syntax highlighting are:

- JavaScript
- TypeScript
- JSON
- YAML

### Hover Over

Hover over the mark up text for additional information.

<img src="https://raw.githubusercontent.com/speechmarkdown/speechmarkdown-vscode/master/images/hoverover.png" width="80%" alt="Hover over example"/>

### Speech Markdown Documents (.smd)

Files with the extension `.smd` or `.speechmarkdown` open in the language mode "Speech Markdown". In these documents:

- **IntelliSense** opens directly after typing `#[`, `(sometext)[`, `[` or `;` (no ctrl+space needed). After a single `[`, common ElevenLabs audio tags such as `laughs` or `whispers` are suggested as well.
- **Hover** also explains ElevenLabs audio tags and break short forms like `[500ms]`; for pauses it shows what the selected provider gets.
- **Diagnostics** report unknown modifiers (e.g. `(text)[emphsis:"strong"]`), a missing `]`, and ElevenLabs audio tags that have no effect with the selected TTS provider or ElevenLabs model. Disable with `speechmarkdown.diagnostics.enabled`.
- **Syntax highlighting** colors Speech Markdown modifiers, short forms and breaks, and ElevenLabs audio tags such as `[laughs]` in their own color. Short forms need clear boundaries, so hyphenated words like `E-Mail-Adresse` stay plain text.
- **Editor defaults** suited for prose: word wrap on, minimap off, no word-based suggestions, no highlighting of typographic quotes like „ “. Change them per language in the settings (`[speechmarkdown]`).
- **Inlay hints** name the meaning of short forms such as `++text++` (strong emphasis), `-text-` (reduced emphasis) or `[500ms]` (pause). Disable with `speechmarkdown.inlayHints.enabled`.

`.txt` and `.md` files are no longer opened as Speech Markdown, so plain text and Markdown keep their own features. To use Speech Markdown for such a file, pick "Speech Markdown" from the language mode in the status bar.

### Snippets

All Speech Markdown snippets start with "smd." Here's a list of available snippets along with sample Speech Markdown it produces.

- smd address - Speaks the selected text as a street address.
```
I'm at (150th CT NE, Redmond, WA)[address].
```
- smd audio - Plays short, pre-recorded audio. Value in the tag should be a fully qualified URL to a publically accessible audio file.
```
!["https://intro.mp3"] Welcome back.
```
- smd bleep - 'Bleep' out the content.
```
You can't say (word)[bleep] on TV.
```
- smd break - A pause in speech. Valid values are none, x-weak, weak, medium, strong, x-strong.
```
A pause [break:"250ms"] then continue.
```
- smd break short - A pause in speech. Value is set in milliseconds or seconds.
```
A pause [250ms] then continue. A longer pause [1s] then continue.
```
- smd characters - Speaks a number or text as individual characters.
```
Countdown: (321)[characters]
The word is spelled: (park)[characters]
```
- smd date - Speak the text as a date. Valid date format values are mdy, dmy, ymd (not universally supported), ydm, md, dm, ym, my, y, m, d.
```
The date is (10-11-12)[date:"mdy"].     // October 11th, 2012
The date is (10-11-12)[date:"dmy"].     // November 10th, 2012
The date is (10-11-12)[date:"ymd"].     // Nov 12th, 2010
The date is (10-11-12)[date:"ydm"].     // December 11th, 2010
The date is (10-11)[date:"md"].         // October 11th
The date is (10-11)[date:"dm"].         // November 10th
The date is (10-11)[date:"ym"].         // November 2010
The date is (10-11)[date:"my"].         // October 2011
The date is (10)[date:"y"].             // 2010
The date is (10)[date:"m"].             // October
The date is (10)[date:"d"].             // 10th
```
- smd disappointed - Sets the spoken text to varying levels of disappointment. Valid disappointed modifiers are low, medium (default), high.
```
We can switch (from disappointed)[disappointed] to (really disappointed)[disappointed:"high"].
```
- smd emphasis - Add or remove emphasis from a word or phrase. Valid values are strong, moderate (default), reduced, none.
```
A (strong)[emphasis:"strong"] level
```
- smd excited - Sets the spoken text to varying levels of excitement. Valid values are strong, moderate (default), reduced, none.
```
We can switch (from excited)[excited] to (really excited)[excited:"high"].
```
- smd expletive - 'Bleep' out the content.
```
You said (word)[expletive] at school.
```
- smd fraction - Speaks the value as a fraction.
```
Add (2/3)[fraction] cup of milk.
Add (1+1/2)[fraction] cups of flour.
```
- smd interjection - Speaks the text in a more expressive voice.
```
(Wow)[interjection], I didn't see that coming.
```
- smd ipa - Provides a phonemic/phonetic pronunciation for the contained text using the International Phonetic Alphabet (IPA).
```
You say, (pecan)[ipa:"pɪˈkɑːn"].
```
- smd lang - Add a lang modifier. Valid values are en-US, en-AU, en-GB, en-IN, de-DE, es-ES, it-IT,j a-JP, fr-FR.
```
In Paris, they pronounce it (Paris)[lang:"fr-FR"].
```
- smd number - Speaks a number as a cardinal: one, twenty, twelve thousand three hundred forty five, etc. (same as cardinal)
```
One, two, (3)[number].
```
- smd ordinal - Speaks a number as an ordinal: first, second, third, etc.
```
The others came in 2nd and (3)[ordinal].
```
- smd phone - Speak the number/value as a 7-digit or 10-digit telephone number.
```
My number is NOT (8675309)[phone:"1"].
```
- smd pitch - Raise or lower the tone (pitch) of the speech. Valid values are x-low, low, medium (default), high, x-high.
```
I can speak with my normal pitch, (but also with a much higher pitch)[pitch:"x-high"].
```
- smd rate - Modify the rate of the speech. Valid values are x-slow, slow, medium (default), fast, x-fast.
```
When I wake up, (I speak quite slowly)[rate:"x-slow"].
```
- smd sub - Substitute one word or phrase with a different word or phrase. Often used to expand/clarify abbreviations.
```
My favorite chemical element is (Al)[sub:"aluminum"],
but Al prefers (Mg)["magnesium"].
```
- smd time - Add a time modifier. Valid values are hms12, hms24.
```
The time is (2:30pm)[time:"hms12"].
The time is (2:30pm)[time:"hms24"].
```
- smd unit - Speaks the value as a unit. Can be a number and unit or just a unit. (e.g. 10 foot, 10 ft, 10 mi, foot, ft, 6'3")
```
I would walk (500 mi)[unit]
```
- smd volume - Modify the volume of the speech. Valid volume modifiers are silent, x-soft, soft, medium, loud, x-loud. Default to medium if not specified.
```
Normal volume for the first sentence. (Louder volume for the second sentence)[volume:"x-loud"].
```
- smd voice - Apply voice modifier and use any Alexa voice. Valid values are Ivy,Joanna, Joey, Justin,Kendra, Kimberly, Matthew, Salli, Nicole, Russell, Amy, Brian, Emma, Aditi, Raveena, Hans, Marlene, Vicki, Conchita, Enrique, Carla, Giorgio, Mizuki, Takumi, Celine, Lea, and Mathieu.
```
Why do you keep switching voices (from one)[voice:"Brian"] (to the other)[voice:"Kendra"]?
```
- smd voice default - Sets the spoken text back to the normal voice for the plaform. Useful when switching to different voices.
```
#[defaults] Now back to normal speech.
```
- smd voice device - Apply voice modifier and switch back to the default device voice.
```
#[voice:'device'] Now back to normal speech.
```
- smd voice dj - Sets the spoken text similar to how a music/media announcer would speak them.
```
#[dj] Welcome back to the Morning Zoo!
```
- smd voice de-DE - Apply voice modifier and limit to de-DE Alexa voices. Valid values are Hans, Marlene, and Vicki.
```
(Wie geht's?)[voice:'Vicki';lang:'de-DE']
```
- smd voice en-AU - Apply voice modifier and limit to en-AU Alexa voices. Valid values are Nicole and Russell.
```
(Bob's gone walkabout)[voice:'Nicole';lang:'en-AU']
```
- smd voice en-ES - Apply voice modifier and limit to es-ES Alexa voices. Valid values are Conchita and Enrique.
```
(Ser pan comido)[voice:'Conchita';lang:'en-ES']
```
- smd voice en-GB - Apply voice modifier and limit to en-GB Alexa voices. Valid values are Amy, Brian, and Emma.
```
(Look on the bright side of life)[voice:'Brian';lang:'en-GB']
```
- smd voice en-IN - Apply voice modifier and limit to en-IN Alexa voices. Valid values are Aditi and Raveena.
```
(How are you?)[voice:'Aditi';lang:'en-IN']
```
- smd voice en-US - Apply voice modifier and limit to en-US Alexa voices. Valid values are Ivy, Joanna, Joey, Justin, Kendra, Kimberly, Matthew, and Salli.
```
(I don't sound like Alexa.)[voice:'Salli';lang:'en-US']
```
- smd voice fr-FR - Apply voice modifier and limit to fr-FR Alexa voices. Valid values are Celine, Lea, and Mathieu.
```
(Ça marche!)[voice:'Mathieu';lang:'fr-FR']
```
- smd voice it-IT - Apply voice modifier and limit to it-IT Alexa voices. Valid values are Carla and Giorgio.
```
(In bocca al lupo)[voice:'Carla';lang:'it-IT']
```
- smd voice ja-JP - Apply voice modifier and limit to ja-JP Alexa voices. Valid values are Mizuki and Takumi.
```
(海千山千)[voice:'Mizuki';lang:'ja-JP']
```
- smd voice newscaster - Sets the spoken text similar to how a news announcer would speak them.
```
#[newscaster] And now for today's top stories.
```
- smd whisper - Speak text in a whispered voice.
```
I want to tell you a secret. (I am not a real human.)[whisper]
```
There are two approaches to applying snippets.

#### Text Selection

1. Highlight the text.
2. Select F1
3. Locate the _Insert Snippets_ command
4. Locate the Speech Markdown snippet

<img src="https://raw.githubusercontent.com/speechmarkdown/speechmarkdown-vscode/master/images/snippetsample01.gif" width="80%" alt="Snippet text selection"/>

#### Insert Snippet

1. Position the cursor in the string literal where you want to insert a snippet.
2. Type "smd" and use _ctrl+space bar_
3. Select the snippet

<img src="https://raw.githubusercontent.com/speechmarkdown/speechmarkdown-vscode/master/images/snippetsample02.gif" width="65%" alt="Snippet text selection"/>

#### Enable Intellisense in TypeScript and JavaScript

By default Visual Studio Code does not provide IntelliSense handling in strings. For more information, please see:

[TS/JS Path Quick Suggestion IntelliSense Does Not Work Unless QuickSuggestions.strings is enabled #23962](https://github.com/microsoft/vscode/issues/23962)

**NOTE:** IntelliSense in strings is _not_ available in JSON or YAML. If you wish to use Intellisense in JSON files you can temporarily change the file extension to _js_.

If you wish to enabled IntelliSense in strings apply the following settings to your project folder.

1. Create a .vscode folder
2. Add the following settings to a new settings.json file:

```json
 "editor.quickSuggestions": {
    "other": true,
    "comments": false,
    "strings": true
  }
```

<img src="https://raw.githubusercontent.com/speechmarkdown/speechmarkdown-vscode/master/images/enableperproject.png" width="80%" alt="Intellisense Directions"/>

Once configured, IntelliSense works in JavaScript and TypeScript:

<img src="https://raw.githubusercontent.com/speechmarkdown/speechmarkdown-vscode/master/images/snippetsample02.gif" width="80%" alt="IntelliSense Sample Snippets"/>

## Commands & Hotkeys

| Command                                 | Description                                 | Default Hotkey      |
|------------------------------------------|---------------------------------------------|---------------------|
| `speechmarkdown.speakText`               | Speak selected text or entire document      | Ctrl+Shift+S        |
| `speechmarkdown.listVoices`              | List and select available voices            | Ctrl+Shift+L        |
| `speechmarkdown.selectTTSProvider`       | Select TTS provider                         | Ctrl+Alt+P          |
| `extension.speechmarkdownpreview`        | Convert Speech Markdown to SSML (selection) | *(Command Palette)* |
| `extension.speechmarkdownspeakpolly`     | Speak selected SSML (Amazon Polly)          | *(Command Palette)* |
| `extension.speechmarkdownspeakpollyneural`| Speak selected SSML (Amazon Neural)         | *(Command Palette)* |
| `speechmarkdown.addVoice` / `removeVoice` | Add or remove a voice profile              | *(Command Palette)* |
| `speechmarkdown.setCredentials`          | Store credentials of a provider (SecretStorage) | *(Command Palette)* |
| `speechmarkdown.importCredentials`       | Import credentials from a JSON file         | *(Command Palette)* |
| `speechmarkdown.eyeTracking.showPanel`   | Open the eye tracking panel                 | *(Command Palette)* |
| `speechmarkdown.eyeTracking.newDocument` | New Speech Markdown document                | *(Command Palette)* |
| `speechmarkdown.eyeTracking.exportAudio` | Export the document as MP3 (with speakers)  | *(Command Palette)* |
| `speechmarkdown.eyeTracking.importLexicon` | Learn words from a text file              | *(Command Palette)* |
| `speechmarkdown.eyeTracking.showStats` / `resetStats` | Show or reset the input statistics (KSR) | *(Command Palette)* |

> **Tip:** All commands are available from the Command Palette (`Ctrl+Shift+P`).

## Configuration

Set these in your VS Code settings (Settings UI or `settings.json`):

### Provider Credentials & Options

| Setting (UI Name)                | Description / Example Value                        |
|----------------------------------|----------------------------------------------------|
| **TTS Provider**                 | Select the default TTS provider (e.g., Amazon Polly, ElevenLabs, OpenAI, etc.) |
| **Amazon Polly Access Key ID**   | Your AWS account access key ID                     |
| **Amazon Polly Secret Access Key**| Your AWS account secret access key                 |
| **Amazon Polly Region**          | AWS region for Polly (e.g., us-east-1)             |
| **Amazon Polly Voice**           | Default voice for Polly (e.g., Joanna, Matthew)    |
| **ElevenLabs API Key**           | Your ElevenLabs API key                            |
| **ElevenLabs Voice ID**          | Voice ID from your ElevenLabs account              |
| **ElevenLabs Model**          | Select the model to use for synthesis, e.g. 'eleven_v3'              |
| **OpenAI API Key**               | Your OpenAI API key for TTS                        |
| **OpenAI Voice**                 | Voice for OpenAI TTS (e.g., alloy, echo, nova)     |
| **OpenAI Model**                 | TTS model for OpenAI (e.g., gpt-4o-mini-tts)       |
| **Azure Subscription Key**       | Your Azure subscription key for TTS                |
| **Azure Region**                 | Azure region (e.g., eastus, westeurope)            |
| **Azure Voice**                  | Voice for Azure TTS (e.g., en-US-AriaNeural)       |
| **Google Key File Path**         | Path to Google Cloud service account JSON key       |
| **Google Voice**                 | Voice for Google TTS                               |
| **PlayHT API Key**               | Your PlayHT API key                                |
| **PlayHT User ID**               | Your PlayHT user ID                                |
| **PlayHT Voice**                 | Voice for PlayHT TTS                               |
| **IBM Watson API Key**           | Your IBM Watson API key                            |
| **IBM Watson Region**            | IBM Watson region                                  |
| **IBM Watson Instance ID**       | IBM Watson instance ID                             |
| **IBM Watson Voice**             | Voice for IBM Watson TTS                           |
| **WitAI Token**                  | Your WitAI token                                   |
| **WitAI Voice**                  | Voice for WitAI TTS                                |
| **Windows SAPI Voice**           | Voice for Windows SAPI TTS (Windows only)          |
| **eSpeak NG Voice**              | Voice for eSpeak NG TTS                            |
| **eSpeak NG WASM Voice**         | Voice for eSpeak NG WASM TTS                       |
| **SherpaOnnx Model Path**        | Path to SherpaOnnx model                           |
| **SherpaOnnx Token**             | SherpaOnnx token                                   |
| **SherpaOnnx Voice**             | Voice for SherpaOnnx TTS                           |

> **Note:** Credentials entered with `Speech Markdown: Set Credentials for Provider` are kept in SecretStorage and take precedence over these settings. The setting **TTS Provider** (`speechmarkdown.ttsProvider`) is deprecated: provider and voice are chosen as [voice profiles](#voice-profiles).

### Voice Profiles and Eye Tracking

| Setting                                        | Description / Example Value |
|------------------------------------------------|-----------------------------|
| `speechmarkdown.voiceProfiles`                 | List of `{ id, label, provider, voice, lang }`, easiest to edit with *Add Voice* |
| `speechmarkdown.defaultVoiceProfile`           | Profile that is active on first start |
| `speechmarkdown.quotas`                        | Monthly character limit per provider, e.g. `{ "witai": 100000 }` |
| `speechmarkdown.eyeTracking.speakers`          | Speaker names for `@Name:` lines → profile ID, e.g. `{ "Anna": "azure-katja" }` |
| `speechmarkdown.eyeTracking.autoSpace`         | Insert a space after accepting a word (default: on) |
| `speechmarkdown.eyeTracking.inlineSuggestions` | Ghost text suggestions in the editor (default: on) |

Settings of the former standalone extension *Prosody Eye* (`prosodyEye.*`) are taken over once.

### Output

| Setting (UI Name)    | Description / Example Value                        |
|---------------------|----------------------------------------------------|
| **Output Directory** | Directory to save generated audio files (default: `~/tts-output`). The MP3 export of the eye tracking panel uses it too (default: next to the document). |

---

### How to Configure Settings

You can access the SpeechMarkdown extension settings in several ways:

![How to Configure SpeechMarkdown Settings (GIF)](settings.gif)


**Method 1: Using the Settings Icon**
1. Click the **gear icon** (⚙️) in the bottom left corner of VS Code.
2. Select **Settings** from the menu.
3. In the search bar at the top, type `SpeechMarkdown`.
4. Adjust the settings for your chosen TTS provider (e.g., API keys, region, voice) and set the **Output Directory** if desired.

![Step-by-step: Configure SpeechMarkdown Settings in VS Code](ttsouput.png)


**Method 2: Using the Command Palette**
1. Press `Ctrl+Shift+P` (or `Cmd+Shift+P` on Mac) to open the Command Palette.
2. Type and select `Preferences: Open Settings (UI)`.
3. Search for `SpeechMarkdown` in the settings search bar.
4. Configure the necessary fields as above.

## Development & Running

### Prerequisites

- [Node.js](https://nodejs.org/) (LTS) and npm
- Visual Studio Code 1.98 or newer
- For dwell selection only: Windows, a Tobii eye tracker and the Tobii software (it installs the 32-bit `tobii_stream_engine.dll` used by the gaze bridge)

### Build and Run the Extension Locally

1. **Install dependencies:**
   ```sh
   npm install
   ```

2. **Build the extension:**
   - Use the VS Code Run/Debug panel and click the green **Launch Ext** button (or press `F5`).
   - Or, run the following in your terminal:
     ```sh
     npm run webpack
     ```

### Package and Install as VSIX

`F5` starts a separate development window. To use the extension in your normal VS Code:

```sh
npm install
npm run package
code --install-extension speechmarkdown-vscode-0.0.22.vsix --force
```

Then reload VS Code (`Developer: Reload Window`). The file name contains the version from `package.json`. Instead of the last command you can also use *Extensions* view → `…` → *Install from VSIX…*.

### Demo: Running the Extension

![Running the Extension Demo](runningextension.gif)

---

### Running Commandline Tests

The folder ```test/src/``` contains several tests with different TTS providers using the same example text extracted from selected text files of the ```examples``` folder.

#### Run tests

1. Configure your TTS providers (API keys, voiceId to be used,...) in the file ```.env``` of the root folder. Copy ```.env.example``` and modify it.
**Don't add the file to the git repository to not expose any API keys!!**
1. Install the dependencies: ```npm install```
2. Run a single test:
```node test/src/node test/src/test-simple-smd.js```

Unit tests of the eye tracking features (prediction, tags, providers, WAV to MP3), no API keys needed:
```npm run test:eye```

## Accessibility

- All major commands are accessible via keyboard shortcuts.
- Status bar buttons are screen reader friendly.
- Quick pick menus for provider and voice selection.
- Writing and speaking without a physical keyboard: the [eye tracking panel](#writing-and-speaking-with-eye-tracking) works with eye trackers, head mice and other pointing devices.

## Third-Party Notices

- [lamejs](https://github.com/zhuker/lamejs) (LGPL-3.0) converts WAV output (e.g. Windows SAPI) to MP3. It is shipped unchanged as a separate file in `dist/lamejs/` and loaded at runtime.

