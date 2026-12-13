import { LitElement, css, html } from 'lit';
import { GreetingController } from '../controllers/greeting-controller';

/** A component draws what its controller holds. It keeps no state of its own. */
export class StatusLine extends LitElement {
  static styles = css`
    p {
      margin: 0;
    }
  `;

  private readonly greeting = new GreetingController(this, 'shop');

  render() {
    return html`<p>${this.greeting.text}</p>`;
  }
}

customElements.define('shop-status', StatusLine);
