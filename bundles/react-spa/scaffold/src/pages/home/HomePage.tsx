import { Welcome } from '../../features/welcome/Welcome';
import { Page } from '../../shared/ui/Page';

/** The first page. A page combines features; it holds no rules of its own. */
export function HomePage() {
  return (
    <Page title="{{name}}">
      <Welcome name="{{name}}" />
    </Page>
  );
}
