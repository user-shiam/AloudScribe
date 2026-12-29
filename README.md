# AloudScribe

Read documents aloud. Turn audio and video into text. It runs on your own computer:

- **Reads documents aloud**, marking each line as it is spoken. It opens Markdown, Word (.docx and .doc), PDF, PowerPoint, Excel, CSV, HTML, plain text and code.
- **Turns English audio or video into text**, with timed lines you can correct. You can save the result as text, Word or subtitles.

There is no account, API key or usage fee.

**Try the document reader in your browser: https://user-shiam.github.io/AloudScribe/**

The web page reads documents aloud. Transcription and old .doc files need the Windows version below.

## Requirements

- Windows 10 or 11
- [Node.js](https://nodejs.org) 22 or newer
- [Python](https://www.python.org) 3.13, only for transcription
- A current version of Edge or Chrome

## Start

1. Download or clone this repository.
2. Double-click `start.cmd`. The first start installs what it needs.
3. AloudScribe opens at http://localhost:4310.

To use another port in PowerShell, run `npm install` once, then:

```powershell
$env:PORT=4311; node server.js
```

## Set up transcription

Run `transcriber\setup.cmd` once. Then choose **Transcribe audio or video** in AloudScribe.

The speech model downloads the first time you use it. The most accurate model is about 1.6 GB. After that, transcription works offline.

Add names and unusual words to the names box before you start. This helps the model spell them correctly. Always check the result, because it can mishear words and leave out repeated ones.

Some files, such as HEVC phone videos and WMA audio, use a format the browser cannot play. AloudScribe makes a temporary copy that plays.

## Privacy

- Documents are opened on your computer. Audio and video are transcribed there too, and the temporary copies are deleted when the work ends.
- Reading aloud uses the voices in your browser. Some of them, such as the "Online" voices in Edge, send the text to the browser maker's speech service. Choose a voice installed on your computer for private text.
- The server accepts connections only from your own computer. It is not meant to be hosted on the internet.

## Update the web page

`npm run build:site` creates the web version in `site`. Publish the contents of that folder to the `gh-pages` branch.

## Built with

[faster-whisper](https://github.com/SYSTRAN/faster-whisper), [PyAV](https://github.com/PyAV-Org/PyAV), [PDF.js](https://github.com/mozilla/pdf.js), [Mammoth](https://github.com/mwilliamson/mammoth.js), [Marked](https://github.com/markedjs/marked), [DOMPurify](https://github.com/cure53/DOMPurify), [JSZip](https://github.com/Stuk/jszip), [SheetJS](https://sheetjs.com) and [word-extractor](https://github.com/morungos/node-word-extractor).

## Licence

[MIT](LICENSE). The libraries and speech models it installs have their own licences.
