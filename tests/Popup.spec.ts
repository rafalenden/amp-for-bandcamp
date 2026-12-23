import { test, expect } from './fixtures';

test('popup saves settings and restores them after reopening', async ({
  extension,
}) => {
  const popup = await extension.openPopup();
  const keyboardShortcuts = popup.getByRole('checkbox', {
    name: 'Enable keyboard shortcuts',
  });
  await expect(keyboardShortcuts).toBeEnabled();
  await expect(keyboardShortcuts).toBeChecked();
  await expect(popup.locator('#seekSeconds')).toHaveAttribute('max', '120');

  await popup.getByRole('slider', { name: 'Track volume' }).fill('42');
  await expect(popup.locator('#volumeValue')).toHaveText('42%');
  await popup.getByRole('slider', { name: 'Seek duration' }).fill('60');
  await keyboardShortcuts.uncheck();
  await expect(popup.locator('#keyboardShortcutsSection')).toBeHidden();
  await expect(popup.locator('#seekDurationSection')).toBeHidden();
  await popup
    .getByRole('checkbox', { name: 'Show BPM of the playing track' })
    .uncheck();

  // Opening another popup verifies storage independently of the first React tree.
  const reopened = await extension.openPopup();
  await expect(
    reopened.getByRole('checkbox', { name: 'Enable keyboard shortcuts' }),
  ).not.toBeChecked();
  await expect(reopened.locator('#volumeSlider')).toHaveValue('42');
  await expect(
    reopened.getByRole('checkbox', { name: 'Show BPM of the playing track' }),
  ).not.toBeChecked();
  await reopened
    .getByRole('checkbox', { name: 'Enable keyboard shortcuts' })
    .check();
  await expect(reopened.locator('#seekSeconds')).toHaveValue('60');
  await expect(popup.locator('#keyboardShortcutsSection')).toBeVisible();
  await expect(reopened.getByRole('alert')).toHaveCount(0);
});

test('popup remembers whether the keyboard shortcuts are expanded', async ({
  extension,
}) => {
  const open = async () => {
    const popup = await extension.openPopup();
    await expect(popup.locator('#volumeSlider')).toBeEnabled();
    return {
      toggle: popup.getByRole('button', { name: 'Keyboard Shortcuts' }),
      shortcuts: popup.locator('#keyboardShortcutsSection dl'),
    };
  };
  const first = await open();
  await expect(first.toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(first.shortcuts).toBeVisible();
  await first.toggle.click();
  await expect(first.toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(first.shortcuts).toBeHidden();

  const second = await open();
  await expect(second.toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(second.shortcuts).toBeHidden();
  await second.toggle.click();
  await expect(second.shortcuts).toBeVisible();

  const third = await open();
  await expect(third.toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(third.shortcuts).toBeVisible();
});

test('clicking a shortcut records a new key for it', async ({ extension }) => {
  const popup = await extension.openPopup();
  const key = (action: string) =>
    popup.getByRole('button', { name: `Change shortcut for ${action}` });
  const reset = popup.getByRole('button', { name: 'Reset' });
  await expect(key('Play/pause')).toBeEnabled();
  await expect(reset).toBeHidden();

  // Escape leaves the shortcut as it was.
  await key('Play/pause').click();
  await expect(popup.getByRole('status')).toHaveText(/Press a key/);
  await key('Play/pause').press('Escape');
  await expect(popup.getByRole('status')).toBeHidden();
  await expect(key('Play/pause')).toHaveText('space');

  await key('Play/pause').click();
  await key('Play/pause').press('p');
  await expect(key('Play/pause')).toHaveText('p');
  await expect(popup.getByRole('status')).toBeHidden();

  // A key that another action has is swapped with this one's.
  await key('Add track to wishlist').click();
  await key('Add track to wishlist').press('p');
  await expect(key('Add track to wishlist')).toHaveText('p');
  await expect(key('Play/pause')).toHaveText('w');

  // Space is recorded, instead of pressing the button a second time.
  await key('Next track').click();
  await key('Next track').press('Space');
  await expect(key('Next track')).toHaveText('space');
  await expect(popup.getByRole('status')).toBeHidden();

  // Modifiers are part of a shortcut, and are named as the system names them.
  await key('Seek forward').click();
  await key('Seek forward').press('Shift+ArrowRight');
  await expect(key('Seek forward')).toHaveText(/^(⇧→|shift\+→)$/);

  const reopened = await extension.openPopup();
  await expect(reopened.locator('#keyboardShortcutsSection dt')).toHaveText([
    'w',
    '↑',
    'space',
    /^(⇧→|shift\+→)$/,
    '←',
    'p',
    'm',
    'enter',
  ]);

  await reset.click();
  await expect(reopened.locator('#keyboardShortcutsSection dt')).toHaveText([
    'space',
    '↑',
    '↓',
    '→',
    '←',
    'w',
    'm',
    'enter',
  ]);
  await expect(reset).toBeHidden();
});
