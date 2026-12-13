import { LitElement, html } from 'lit';
import '../components/shop-status';

/** The shell of shop: the top element. It registers the components by importing them and lays out the page. */
export class App extends LitElement {
  render() {
    return html`
      <main>
        <h1>shop</h1>
        <shop-status></shop-status>
      </main>
    `;
  }
}

customElements.define('shop-app', App);
