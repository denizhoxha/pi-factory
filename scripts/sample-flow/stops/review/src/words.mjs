export function words(text) {
  // A number such as 3.14 has no white space inside, so it is one word.
  return text.split(/\s+/).filter(Boolean).length;
}
