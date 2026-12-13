import type { ReactiveController, ReactiveControllerHost } from 'lit';
import { greeting } from '../services/greeting';

/** A controller holds state and work for the element that hosts it, and asks the host to draw again when it changes. */
export class GreetingController implements ReactiveController {
  text = '';
  private readonly host: ReactiveControllerHost;
  private readonly name: string;

  constructor(host: ReactiveControllerHost, name: string) {
    this.host = host;
    this.name = name;
    host.addController(this);
  }

  hostConnected(): void {
    this.text = greeting(this.name);
    this.host.requestUpdate();
  }
}
