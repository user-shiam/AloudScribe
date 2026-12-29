// Opens a transcript sent over from the Transcribe page, through AloudScribe's normal file input.
const sent = sessionStorage.getItem('transcript');
if (sent) {
  sessionStorage.removeItem('transcript');
  const { name, text } = JSON.parse(sent);
  const files = new DataTransfer();
  files.items.add(new File([text], name, { type: 'text/plain' }));
  const input = document.getElementById('file');
  input.files = files.files;
  input.dispatchEvent(new Event('change'));
}
