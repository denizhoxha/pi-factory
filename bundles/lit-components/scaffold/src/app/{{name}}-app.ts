import { LitElement, html } from 'lit';
import '../components/{{name}}-status';

/** The shell of {{name}}: the top element. It registers the components by importing them and lays out the page. */
export class App extends LitElement {
  render() {
    return html`
      <main>
        <h1>{{name}}</h1>
        <{{name}}-status></{{name}}-status>
      </main>
    `;
  }
}

customElements.define('{{name}}-app', App);
