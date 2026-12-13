import { render, screen } from '@testing-library/react';
import { expect, test } from 'vitest';
import { Welcome } from './Welcome';

// The scaffold's one test: a component is rendered and read as a user reads it. Keep it or replace it.
test('Welcome says that the app runs', () => {
  render(<Welcome name="{{name}}" />);
  expect(screen.getByText('{{name}} is running.')).toBeVisible();
});
