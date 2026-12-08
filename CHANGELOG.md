# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]
- Hover and IntelliSense in Speech Markdown documents (.smd), triggered by `[` and `;`
- Hover and completion for ElevenLabs audio tags and break short forms
- Diagnostics: unknown modifiers, missing `]`, audio tags the selected provider ignores
- Inlay hints for short forms (`++text++`, `+text+`, `~text~`, `-text-`, `[500ms]`)
- `.txt` and `.md` files are no longer associated with Speech Markdown
- Syntax highlighting of Speech Markdown and ElevenLabs audio tags in .smd documents
- Emphasis short forms (`++`, `+`, `~`, `-`) need word boundaries: no more false matches in `E-Mail-Adresse`
- Editor defaults for Speech Markdown documents (word wrap, no minimap, no word-based suggestions)
- Eye tracking panel: on-screen keyboard with word and phrase prediction, story bar, rest mode, tag buttons,
  playback of sentence/paragraph/document, speaker lines (`@Name:`), MP3 export and keystroke saving rate
- Ghost text (inline suggestions) for words, phrases and speakers
- Voice profiles (provider + voice) shared by status bar, Speak Text, diagnostics and the eye tracking panel;
  the selected voice is kept across restarts
- All js-tts-wrapper engines; credentials in SecretStorage with the `speechmarkdown.<provider>.*` settings as fallback
- Audio cache and monthly quotas per provider; WAV output is converted to MP3 (lamejs)
- Windows SAPI speaks with the language of the voice instead of `xml:lang="en"`
- `.ssml` files are sent as raw SSML by Speak Text
- `speechmarkdown.ttsProvider` is deprecated and no longer written on startup
- English UI with German translation for the new features
- Dwell selection in the eye tracking panel: a gaze bridge reads Tobii gaze points via the Tobii Stream Engine,
  buttons trigger by resting the gaze on them (no click per key)
- Dwell secondary function: closing the left eye types upper case letters and makes ⌫ delete a word
- Spaced keyboard layout for dwell selection (larger gaps, fewer keys, status in the top bar)
- Pauses are interchangeable: `[12s]`, `[break:"strong"]` work with ElevenLabs (via speechmarkdown-js),
  `[short pause]`, `[pause]`, `[long pause]` work with SSML providers; eleven_v3 gets pause tags, v2 models `<break>`
- Rejected or missing credentials: the error offers *Change credentials*, Add Voice checks the credentials with the provider first
  (some providers, e.g. Mistral, list their voices without a request) and retries after the change;
  new *Credentials* button on the Voice & Export page of the eye tracking panel

## [0.0.15] - 2024-04-27
- Added new Polly voices to snippets
- Supported VoiceId mappings for AWS Polly client
- Minor bug fixes

## [0.0.14] - 2023-03-25
- Minor readme updates
- Upgraded dependency versions
- Added ap-south-1 to list of AWS regions in extension configuration
- Required minimum 1.76.0 engines.vscode

## [0.0.13] - 2022-12-23
- Fixed typos
- Upgraded to speechmarkdown-js 2.1.0

## [0.0.12] - 2022-12-11

- Play SSML generated from Speech Markdown through Amazon Polly or Amazon Polly Neural

## [0.0.11] - 2022-12-08

- Upgraded to speech-markdown 2.0.0
- Upgraded dependent libraries to latest
- Updated hover over information to be current with speechmarkdown-js 2.0.0
- Added support for the following providers for "Speech Markdown to SSML" context menu:
  - amazon-polly
  - amazon-polly-neural
  - microsoft-azure

## [0.0.10] - 2021-01-26

- Upgraded speechmarkdown-js to 1.8

## [0.0.9] - 2020-07-17

- Removed support for cardinal modifier as it is not supported in SpeechMarkdown
- Changed default SSML output to include speak tags
- Added four configuration settings:
  - speechmarkdown.includeFormatterComment
  - speechmarkdown.includeParagraphTags
  - speechmarkdown.includeSpeakTags
  - speechmarkdown.preserveEmptyLines

## [0.0.8] - 2020-07-14

- Output selected text in SpeechMarkdown output channel
- Added an editor context menu option which provides SSML that results from selected Speech Markdown text.

## [0.0.7] - 2020-07-12

- Corrected snippet typos and updated snippet documentation.

## [0.0.6] - 2020-07-11

- Completion handlers for JSON, YAML, JavaScript, and TypeScript (use Ctrl+space bar for autocompletion)
- Removed documentation images from deployed package to reduce package size
- Updated dependent packages for vulnerability fixes
- Fixed the smd rate and smd time snippets
- Moved Salli Alexa voice to en-US from en-AU
- Corrected typo in smd voice fr-FR snippet
- Syntax highlighing for short form Speech Markdown for emphasis

## [0.0.5] - 2020-02-23

- Added snippets for all formatting tags
- Added an indicator in hover over text for Bixby support
- Updated ReadMe documentation to show how to enabled IntelliSense in strings for JavaScript and TypeScript
- Significant updates to tighten the Speech Markdown grammar by using targeted Regular Expressions
- Added syntax highlighting for audio tag
- Added hover over support for YAML

## [0.0.4] - 2020-02-22

- Added YAML syntax highlighting support for Speech Markdown

## [0.0.3] - 2020-02-18

- listing Bixby in hover over information

## [0.0.2] - 2020-02-16

- basic smd snippets
- Speech Markdown syntax highlighting for javascript, typescript, and json
- Speech Markdown hover over support for javascript, typescript, and json
