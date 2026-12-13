import { LitElement, html } from 'lit';
import { price } from '../services/prices';

/** A price tag: a component reaching past the controllers into a service. */
export class PriceTag extends LitElement {
  static properties = { item: { type: String } };
  declare item: string;

  render() {
    return html`<p>${(price(this.item) / 100).toFixed(2)} €</p>`;
  }
}

customElements.define('shop-price', PriceTag);
