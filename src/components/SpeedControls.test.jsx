import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import SpeedControls from './SpeedControls';
import { createCareerRun, evaluateCareerRun } from '../simulation/careerRun';

const { dispatch, gameState } = vi.hoisted(() => ({
  dispatch: vi.fn(),
  gameState: { current: { paused: false, speed: 4 } },
}));
vi.mock('../state/GameContext', () => ({
  useGameState: () => gameState.current,
  useDispatch: () => dispatch,
}));

describe('SpeedControls', () => {
  beforeEach(() => {
    dispatch.mockClear();
    gameState.current = { paused: false, speed: 4 };
  });

  it('renders the bottom control row in AMOLED black', () => {
    render(<SpeedControls />);

    expect(screen.getByRole('button', { name: '1x' }).parentElement).toHaveStyle({
      background: '#000000',
    });
  });

  it('names the selected scenario in the decision-pause status', () => {
    const run = createCareerRun({ scenarioId: 'lunch-shift', runId: 'paused-lunch', startedAt: 36000 });
    gameState.current = { paused: false, speed: 1,
      restaurant: { gameTime: 50400, reputation: 1 },
      careerRun: evaluateCareerRun(run, { gameTime: 50400, reputation: 1 }),
    };
    render(<SpeedControls />);

    expect(screen.getByText('Paused for Lunch Shift decision')).toBeInTheDocument();
  });

  it('requests a whole-layout fit from the bottom control row', () => {
    const onFit = vi.fn();
    render(<SpeedControls onFit={onFit} />);

    fireEvent.click(screen.getByRole('button', { name: 'Fit' }));

    expect(onFit).toHaveBeenCalledOnce();
  });

  it('publishes the selected speed through aria-pressed, including while paused', () => {
    gameState.current = { paused: true, speed: 2 };
    const view = render(<SpeedControls />);

    expect(screen.getByRole('button', { name: '1x' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('button', { name: '2x' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: '4x' })).toHaveAttribute('aria-pressed', 'false');

    gameState.current = { paused: true, speed: 4 };
    view.rerender(<SpeedControls />);

    expect(screen.getByRole('button', { name: '1x' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('button', { name: '2x' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('button', { name: '4x' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('toggles once on Space, not on key repeat', () => {
    render(<SpeedControls />);
    fireEvent.keyDown(window, { key: ' ', code: 'Space' });
    fireEvent.keyDown(window, { key: ' ', code: 'Space', repeat: true });

    expect(dispatch.mock.calls).toEqual([[{ type: 'TOGGLE_PAUSE' }]]);
  });

  it('toggles once per distinct Space keypress', () => {
    render(<SpeedControls />);
    fireEvent.keyDown(window, { key: ' ', code: 'Space' });
    fireEvent.keyDown(window, { key: ' ', code: 'Space' });

    expect(dispatch.mock.calls).toEqual([
      [{ type: 'TOGGLE_PAUSE' }],
      [{ type: 'TOGGLE_PAUSE' }],
    ]);
  });

  it.each([
    ['input', host => {
      const input = document.createElement('input');
      host.append(input);
      return input;
    }],
    ['textarea', host => {
      const textarea = document.createElement('textarea');
      host.append(textarea);
      return textarea;
    }],
    ['select', host => {
      const select = document.createElement('select');
      host.append(select);
      return select;
    }],
    ['button', host => {
      const button = document.createElement('button');
      host.append(button);
      return button;
    }],
    ['disclosure summary', host => {
      const details = document.createElement('details');
      const summary = document.createElement('summary');
      details.append(summary);
      host.append(details);
      summary.focus();
      return summary;
    }],
    ['contenteditable ancestor', host => {
      const editable = document.createElement('div');
      editable.setAttribute('contenteditable', 'true');
      const child = document.createElement('span');
      editable.append(child);
      host.append(editable);
      return child;
    }],
  ])('leaves a focused %s untouched by the Space shortcut', (_label, createTarget) => {
    render(<SpeedControls />);
    const host = document.createElement('div');
    document.body.append(host);
    try {
      const target = createTarget(host);
      expect(fireEvent.keyDown(target, { key: ' ', code: 'Space' })).toBe(true);
    } finally {
      host.remove();
    }

    expect(dispatch).not.toHaveBeenCalled();
  });

  it.each(['altKey', 'ctrlKey', 'metaKey', 'shiftKey'])(
    'ignores Space held with %s', modifier => {
      render(<SpeedControls />);
      fireEvent.keyDown(window, { key: ' ', code: 'Space', [modifier]: true });

      expect(dispatch).not.toHaveBeenCalled();
    },
  );

  it('ignores Space emitted during IME composition', () => {
    render(<SpeedControls />);
    fireEvent.keyDown(window, { key: ' ', code: 'Space', isComposing: true });

    expect(dispatch).not.toHaveBeenCalled();
  });

  it('ignores a Space keydown that a prior handler already handled', () => {
    render(<SpeedControls />);
    const swallow = event => event.preventDefault();
    document.addEventListener('keydown', swallow);
    try {
      fireEvent.keyDown(document.body, { key: ' ', code: 'Space' });
    } finally {
      document.removeEventListener('keydown', swallow);
    }

    expect(dispatch).not.toHaveBeenCalled();
  });

  it('prevents the default action of an unhandled Space keydown', () => {
    render(<SpeedControls />);

    expect(fireEvent.keyDown(window, { key: ' ', code: 'Space' })).toBe(false);
    expect(dispatch.mock.calls).toEqual([[{ type: 'TOGGLE_PAUSE' }]]);
  });

  it('stops toggling after unmount', () => {
    const view = render(<SpeedControls />);
    view.unmount();

    fireEvent.keyDown(window, { key: ' ', code: 'Space' });

    expect(dispatch).not.toHaveBeenCalled();
  });

  it('exposes the shortcut on the pause button and dispatches once on click', () => {
    render(<SpeedControls />);
    const pauseButton = screen.getByRole('button', { name: 'Pause game' });

    expect(pauseButton).toHaveAttribute('aria-keyshortcuts', 'Space');
    expect(pauseButton.title).toMatch(/Space/);

    fireEvent.click(pauseButton);

    expect(dispatch.mock.calls).toEqual([[{ type: 'TOGGLE_PAUSE' }]]);
  });
});
