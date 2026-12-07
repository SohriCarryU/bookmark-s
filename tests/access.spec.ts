import { expect, request, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import type { Bootstrap, User } from '../src/types';
import { fixtureCookies } from './session';

const mockMember: User = { id: 'mock-member', username: 'mock-member', role: 'user', canAddBookmarks: true, canPinBookmarks: false, isOwner: false };

function privateBootstrap(user: User | null): Bootstrap {
  return {
    siteMode: 'private', user, cacheSiteIcons: true, canViewContent: !!user, favoriteBookmarkIds: [],
    categories: user ? [{ id: 'development', name: '开发工具', icon: 'Code2', color: '#6f77eb', sortOrder: 0 }] : [],
    tags: [],
    bookmarks: user ? [{
      id: 'private-bookmark', title: 'Private members bookmark', url: 'https://private.example/member', iconUrl: null,
      description: 'Only signed-in members can read this bookmark.', categoryId: 'development', categoryIds: ['development'],
      pinnedCategoryIds: [], editedBy: [],
      tags: [], clicks: 1, pinned: false, createdAt: '2026-10-07T00:00:00Z', createdBy: user.username,
    }] : [],
    stats: { totalBookmarks: user ? 1 : 0, totalCategories: user ? 1 : 0, totalClicks: user ? 1 : 0 },
  };
}

test('a delayed signed-in bootstrap cannot restore private content after logout', async ({ page }) => {
  let signedIn = false;
  let releaseOldResponse!: () => void;
  let oldRequestStarted!: () => void;
  const release = new Promise<void>(resolve => { releaseOldResponse = resolve; });
  const started = new Promise<void>(resolve => { oldRequestStarted = resolve; });
  await page.route('**/api/bootstrap', async route => {
    // Capture authentication when the request starts, just as the server does.
    if (signedIn) {
      oldRequestStarted();
      await release;
      await route.fulfill({ json: privateBootstrap(mockMember), headers: { 'x-e2e-bootstrap': 'stale' } });
    } else {
      await route.fulfill({ json: privateBootstrap(null), headers: { 'x-e2e-bootstrap': 'anonymous' } });
    }
  });
  await page.route('**/api/auth/login', async route => {
    signedIn = true;
    await route.fulfill({ json: { user: mockMember } });
  });
  await page.route('**/api/auth/logout', async route => {
    signedIn = false;
    await route.fulfill({ json: { ok: true } });
  });

  try {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: '这是一个私人收藏馆', exact: true })).toBeVisible();
    await page.getByRole('button', { name: '登录', exact: true }).click();
    const login = page.getByRole('dialog');
    await login.getByLabel('用户名', { exact: true }).fill(mockMember.username);
    await login.getByLabel('密码', { exact: true }).fill('mock-password');
    await login.getByRole('button', { name: '登录', exact: true }).click();
    await started;
    await expect(login).toHaveCount(0);

    const anonymous = page.waitForResponse(response => response.headers()['x-e2e-bootstrap'] === 'anonymous');
    await page.getByRole('button', { name: '退出', exact: true }).click();
    await (await anonymous).finished();
    await expect(page.getByRole('button', { name: '登录', exact: true })).toBeVisible();
    await expect(page.locator('.bookmark-card')).toHaveCount(0);

    // Only now deliver the older response, which contains both a user and private data.
    const stale = page.waitForResponse(response => response.headers()['x-e2e-bootstrap'] === 'stale');
    releaseOldResponse();
    await (await stale).finished();
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    await expect(page.getByRole('heading', { name: '这是一个私人收藏馆', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: '登录', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: '退出', exact: true })).toHaveCount(0);
    await expect(page.locator('.bookmark-card')).toHaveCount(0);
    await expect(page.getByRole('textbox', { name: '搜索书签' })).toHaveCount(0);
  } finally {
    releaseOldResponse();
  }
});

test('returning to the window refreshes revoked add permission and closes the open editor', async ({ page }) => {
  let canAddBookmarks = true;
  await page.route('**/api/bootstrap', route => {
    const data = privateBootstrap({ ...mockMember, canAddBookmarks, permissions: canAddBookmarks ? ['add_bookmarks'] : [] });
    data.bookmarks = Array.from({ length: 51 }, (_, index) => ({
      ...data.bookmarks[0], id: `private-${index}`, title: `Private bookmark ${String(index + 1).padStart(2, '0')}`,
    }));
    data.stats.totalBookmarks = 51;
    data.stats.totalClicks = 51;
    return route.fulfill({ json: data, headers: { 'x-e2e-permission': canAddBookmarks ? 'allowed' : 'revoked' } });
  });
  await page.goto('/');
  await expect(page.locator('.bookmark-card')).toHaveCount(50);
  const secondPage = page.getByRole('navigation', { name: '书签分页' }).getByRole('button', { name: '第 2 页', exact: true });
  await secondPage.click();
  await expect(secondPage).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('link', { name: '查看 Private bookmark 51 的详情', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '添加书签', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByRole('dialog').getByLabel('网站名称').fill('Unsaved member bookmark');

  canAddBookmarks = false;
  const refreshed = page.waitForResponse(response => response.headers()['x-e2e-permission'] === 'revoked');
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await (await refreshed).finished();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('button', { name: '添加书签', exact: true })).toHaveCount(0);
  await expect(secondPage).toHaveAttribute('aria-current', 'page');
  await expect(page.locator('.bookmark-card')).toHaveCount(1);
  await expect(page.getByRole('link', { name: '查看 Private bookmark 51 的详情', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '退出', exact: true })).toBeVisible();
});

test('many bookmark contributors collapse to a plus with the complete attribution available on hover and focus', async ({ page }) => {
  const data = privateBootstrap(mockMember);
  const editors = Array.from({ length: 16 }, (_, index) => `editor-${String(index + 1).padStart(2, '0')}`);
  data.bookmarks[0].editedBy = editors;
  await page.route('**/api/bootstrap', route => route.fulfill({ json: data }));
  await page.route('**/api/bookmarks/private-bookmark/comments', route => route.fulfill({
    json: { comments: [{ id: 'member-comment', authorName: 'another-member', body: 'Useful for accessibility research.',
      createdAt: '2026-10-07T00:00:00Z', canDelete: false, liked: false, likeCount: 0 }], nextCursor: null },
  }));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await expect(page.locator('.bookmark-card')).toHaveCount(1);
  const authors = page.locator('.bookmark-authors');
  const more = authors.locator('.authors-more');
  await expect(more).toBeVisible();
  await expect(more).toHaveText('+');
  expect(await authors.locator('.author-name').count()).toBeLessThan(editors.length + 1);
  await more.hover();
  const description = await more.getAttribute('title');
  for (const username of [mockMember.username, ...editors]) expect(description).toContain(`@${username}`);
  await more.focus();
  await expect(more).toBeFocused();
  await expect(more).toHaveAttribute('aria-label', /还有 \d+ 位署名用户/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await page.getByRole('link', { name: '查看 Private members bookmark 的详情' }).click();
  const details = page.getByRole('dialog', { name: 'Private members bookmark' });
  await expect(details.locator('.bookmark-detail-contributors li')).toHaveCount(editors.length + 1);
  await expect(details.getByText(`@${editors.at(-1)}`, { exact: true })).toBeVisible();
  await expect(details.getByText('Useful for accessibility research.')).toBeVisible();
  await expect(details.getByText('暂无网页快照')).toBeVisible();
  expect(await details.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
});

test.describe('persisted accounts and settings', () => {
  let admin: APIRequestContext;
  let originalBookmarkIds: Set<string>;
  let originalTagIds: Set<string>;
  let originalUserIds: Set<string>;
  const password = 'bookmark-s-member-e2e-password';

  test.beforeAll(async ({ baseURL }) => {
    admin = await request.newContext({ baseURL, storageState: { cookies: fixtureCookies(baseURL), origins: [] } });
  });

  test.beforeEach(async () => {
    expect((await admin.patch('/api/settings', { data: { siteMode: 'public' } })).ok()).toBeTruthy();
    const data: Bootstrap = await (await admin.get('/api/bootstrap')).json();
    originalBookmarkIds = new Set(data.bookmarks.map(bookmark => bookmark.id));
    originalTagIds = new Set(data.tags.map(tag => tag.id));
    const { users }: { users: User[] } = await (await admin.get('/api/users')).json();
    originalUserIds = new Set(users.map(user => user.id));
  });

  test.afterEach(async () => {
    // Always restore guest access, including when a private-mode assertion fails.
    expect((await admin.patch('/api/settings', { data: { siteMode: 'public' }, maxRetries: 1 })).ok()).toBeTruthy();
    const data: Bootstrap = await (await admin.get('/api/bootstrap')).json();
    for (const bookmark of data.bookmarks) {
      if (!originalBookmarkIds.has(bookmark.id)) expect((await admin.delete(`/api/bookmarks/${bookmark.id}`)).ok()).toBeTruthy();
    }
    for (const tag of data.tags) {
      if (!originalTagIds.has(tag.id)) expect((await admin.delete(`/api/tags/${tag.id}`)).ok()).toBeTruthy();
    }
    const { users }: { users: User[] } = await (await admin.get('/api/users')).json();
    for (const user of users) {
      if (!originalUserIds.has(user.id)) expect((await admin.delete(`/api/users/${user.id}`)).ok()).toBeTruthy();
    }
  });

  test.afterAll(async () => { await admin?.dispose(); });

  async function login(page: Page, username: string, accountPassword = password) {
    await page.getByRole('button', { name: '登录', exact: true }).first().click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('用户名', { exact: true }).fill(username);
    await dialog.getByLabel('密码', { exact: true }).fill(accountPassword);
    await dialog.getByRole('button', { name: '登录', exact: true }).click();
    await expect(dialog).toHaveCount(0);
  }

  async function saveUserGroups(page: Page) {
    const responsePromise = page.waitForResponse(response =>
      response.url().includes('/api/users/') && response.request().method() === 'PATCH');
    await page.getByRole('button', { name: '保存用户组', exact: true }).click();
    expect((await responsePromise).ok()).toBeTruthy();
    await expect(page.getByRole('button', { name: '保存用户组', exact: true })).toHaveCount(0);
  }

  function accountCard(page: Page, username: string) {
    return page.locator('article.users-account').filter({ has: page.getByText(username, { exact: true }) });
  }

  async function updateLevelZeroPermissions(page: Page, add: boolean, pin: boolean) {
    await page.getByRole('button', { name: '编辑 0 级', exact: true }).click();
    const editor = page.getByRole('dialog', { name: '编辑 0 级', exact: true });
    await editor.getByRole('checkbox', { name: '无需审核添加书签', exact: true }).setChecked(add);
    await editor.getByRole('checkbox', { name: '置顶全部书签', exact: true }).setChecked(pin);
    const saved = page.waitForResponse(response => response.url().endsWith('/api/user-groups/group-level-0') && response.request().method() === 'PATCH');
    await editor.getByRole('button', { name: '保存用户组', exact: true }).click();
    expect((await saved).ok()).toBeTruthy();
    await expect(editor).toHaveCount(0);
  }

  test('level group editor saves grouped permissions and usage limits', async ({ page, context, browser, baseURL }) => {
    const { groups } = await (await admin.get('/api/user-groups')).json();
    const { permissions, quotas } = groups.find((group: { id: string }) => group.id === 'group-level-0');
    const username = `e2e-editor-${Date.now()}`;
    const memberResponse = await admin.post('/api/users', { data: { username, password } });
    expect(memberResponse.ok()).toBeTruthy();
    const { user } = await memberResponse.json();
    const bookmarkResponse = await admin.post('/api/bookmarks', { data: {
      title: 'Editable permissions fixture', url: `https://e2e.example/${username}`, categoryId: 'development',
      tags: ['Existing editor tag'],
    } });
    expect(bookmarkResponse.ok()).toBeTruthy();
    const { bookmark } = await bookmarkResponse.json();
    const memberContext = await browser.newContext({ baseURL, storageState: { cookies: fixtureCookies(baseURL, user), origins: [] } });
    try {
      expect((await admin.patch('/api/user-groups/group-level-0', {
        data: { permissions: [], quotas: { bookmarks: null, comments: 1, favorites: 10, tags: 12 } },
      })).ok()).toBeTruthy();
      await context.addCookies(fixtureCookies(baseURL));
      await page.goto('/');
      await page.getByRole('button', { name: '用户管理', exact: true }).click();
      await page.getByRole('button', { name: '用户组与权限', exact: true }).click();
      await page.getByRole('button', { name: '编辑 0 级', exact: true }).click();
      const editor = page.getByRole('dialog', { name: '编辑 0 级', exact: true });
      const fields = editor.getByRole('group', { name: '书签发布与整理', exact: true });
      const publish = fields.getByRole('checkbox', { name: '无需审核添加书签', exact: true });
      const submit = fields.getByRole('checkbox', { name: '需审核添加书签', exact: true });
      const comment = fields.getByRole('checkbox', { name: '发表评论', exact: true });
      const favorite = fields.getByRole('checkbox', { name: '收藏书签', exact: true });
      const publishLimit = fields.getByRole('spinbutton', { name: '累计直接发布书签' });
      const commentLimit = fields.getByRole('spinbutton', { name: '每条书签的评论数' });
      const favoriteLimit = fields.getByRole('spinbutton', { name: '个人收藏总数' });
      const publishUnlimited = fields.getByRole('button', { name: '累计直接发布书签不限', exact: true });
      const commentUnlimited = fields.getByRole('button', { name: '每条书签的评论数不限', exact: true });
      const favoriteUnlimited = fields.getByRole('button', { name: '个人收藏总数不限', exact: true });
      for (const width of [1440, 320]) {
        await page.setViewportSize({ width, height: 900 });
        await expect.poll(() => fields.locator('.users-choice').evaluateAll(rows => {
          const height = rows.at(-1)?.getBoundingClientRect().height;
          return rows.every(row => {
            const bounds = row.getBoundingClientRect();
            if (bounds.height !== height) return false;
            if (!row.classList.contains('users-quota-choice')) return true;
            const toggle = row.querySelector('input[type="checkbox"]')!.getBoundingClientRect();
            const input = row.querySelector('input[type="number"]')!.getBoundingClientRect();
            const unlimited = row.querySelector('button')!.getBoundingClientRect();
            return bounds.width === row.parentElement!.getBoundingClientRect().width &&
              toggle.right < input.left && input.right < unlimited.left && input.top === unlimited.top;
          });
        })).toBe(true);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      }
      await page.setViewportSize({ width: 1440, height: 1000 });
      await expect(publishLimit).toBeDisabled();
      await expect(publishUnlimited).toBeDisabled();
      await expect(publishUnlimited).toHaveAttribute('aria-pressed', 'true');
      await publish.check();
      await expect(submit).not.toBeChecked();
      await submit.check();
      await publishUnlimited.click();
      await publishLimit.fill('2');
      await commentLimit.fill('3');
      await favoriteLimit.fill('4');
      const edits = editor.getByRole('group', { name: '编辑已有书签', exact: true });
      await edits.getByRole('checkbox', { name: '编辑书签简介' }).check();
      const addTags = edits.getByRole('checkbox', { name: '给书签添加标签' });
      const tagLimit = edits.getByRole('spinbutton', { name: '每条书签的标签上限' });
      const tagUnlimited = edits.getByRole('button', { name: '每条书签的标签上限不限', exact: true });
      await expect(tagLimit).toBeDisabled();
      await expect(tagUnlimited).toBeDisabled();
      await addTags.check();
      await tagLimit.fill('2');
      await page.setViewportSize({ width: 320, height: 900 });
      await expect.poll(() => edits.locator('.users-choice').evaluateAll(rows => {
        const height = rows[0].getBoundingClientRect().height;
        const tagRow = rows.find(row => row.classList.contains('users-quota-choice'));
        return rows.every(row => row.getBoundingClientRect().height === height) &&
          tagRow?.getBoundingClientRect().width === tagRow?.parentElement?.getBoundingClientRect().width;
      })).toBe(true);
      await page.setViewportSize({ width: 1440, height: 1000 });
      await editor.getByRole('button', { name: '保存用户组', exact: true }).click();
      await expect(editor).toHaveCount(0);
      await page.getByRole('button', { name: '编辑 0 级', exact: true }).click();
      await expect(submit).toBeChecked();
      await expect(publishLimit).toHaveValue('2');
      await expect(commentLimit).toHaveValue('3');
      await expect(favoriteLimit).toHaveValue('4');
      await expect(tagLimit).toHaveValue('2');
      await publishUnlimited.click();
      await expect(publishLimit).toBeDisabled();
      await publishUnlimited.click();
      await expect(publishLimit).toHaveValue('2');
      await expect(edits.getByRole('checkbox', { name: '编辑书签简介' })).toBeChecked();
      await expect(edits.getByRole('checkbox', { name: '移除书签上的标签' })).not.toBeChecked();
      for (const [toggle, limit] of [[publish, publishLimit], [comment, commentLimit], [favorite, favoriteLimit]]) {
        await toggle.uncheck();
        await expect(limit).toBeDisabled();
        await toggle.check();
        await expect(limit).toBeEnabled();
      }
      await expect(favoriteLimit).toHaveValue('4');
      await publish.uncheck();
      await comment.uncheck();
      await editor.getByRole('button', { name: '保存用户组', exact: true }).click();
      await expect(editor).toHaveCount(0);
      await page.getByRole('button', { name: '编辑 0 级', exact: true }).click();
      await expect(publish).not.toBeChecked();
      await expect(publishLimit).toBeDisabled();
      await expect(publishLimit).toHaveValue('2');
      await expect(comment).not.toBeChecked();
      await expect(commentLimit).toBeDisabled();
      await expect(commentLimit).toHaveValue('0');
      await expect(favoriteLimit).toHaveValue('4');

      const member = await memberContext.newPage();
      await member.goto('/');
      await expect(member.getByRole('button', { name: '添加书签', exact: true })).toHaveCount(0);
      expect((await member.request.post(`/api/bookmarks/${bookmark.id}/comments`, { data: { body: 'Comments disabled' } })).status()).toBe(409);
      await member.getByRole('button', { name: `编辑 ${bookmark.title}`, exact: true }).click();
      const bookmarkEditor = member.getByRole('dialog', { name: '编辑书签', exact: true });
      await expect(bookmarkEditor.getByLabel('网站名称')).toHaveCount(0);
      await expect(bookmarkEditor.getByRole('button', { name: '移除标签 Existing editor tag' })).toHaveCount(0);
      await bookmarkEditor.getByLabel('一句话介绍').fill('Edited by a limited account');
      await bookmarkEditor.getByRole('textbox', { name: /标签/ }).fill('New editor tag');
      await bookmarkEditor.getByRole('button', { name: '保存修改', exact: true }).click();
      await expect(bookmarkEditor).toHaveCount(0);

      const state: Bootstrap = await (await admin.get('/api/bootstrap')).json();
      const updated = state.bookmarks.find(item => item.id === bookmark.id);
      expect(updated?.description).toBe('Edited by a limited account');
      expect(updated?.tags.map(tag => tag.name).sort()).toEqual(['Existing editor tag', 'New editor tag']);
      await member.getByRole('button', { name: `编辑 ${bookmark.title}`, exact: true }).click();
      await expect(bookmarkEditor.getByText(/添加后最多 2 个/)).toBeVisible();
      await bookmarkEditor.getByRole('textbox', { name: /标签/ }).fill('Extra editor tag');
      await bookmarkEditor.getByRole('button', { name: '保存修改', exact: true }).click();
      await expect(bookmarkEditor.getByRole('alert')).toContainText('每条书签最多可有 2 个标签');
      await bookmarkEditor.getByRole('button', { name: '取消', exact: true }).click();
      await member.getByRole('button', { name: '等级与权限', exact: true }).click();
      await expect(member.locator('.levels-overview')).toContainText('0 / 4 个');

      await publish.check();
      await comment.check();
      await publishUnlimited.click();
      await commentUnlimited.click();
      await favoriteUnlimited.click();
      await tagUnlimited.click();
      await expect(tagLimit).toBeDisabled();
      await editor.getByRole('button', { name: '保存用户组', exact: true }).click();
      await expect(editor).toHaveCount(0);
      await page.getByRole('button', { name: '编辑 0 级', exact: true }).click();
      for (const toggle of [publishUnlimited, commentUnlimited, favoriteUnlimited, tagUnlimited]) {
        await expect(toggle).toBeEnabled();
        await expect(toggle).toHaveAttribute('aria-pressed', 'true');
      }
      await member.reload();
      const matrix = member.getByRole('table', { name: '各等级权限' });
      for (const label of ['无需审核添加书签', '发表评论', '收藏书签', '给书签添加标签']) {
        await expect(matrix.getByRole('row', { name: new RegExp(`^${label}`) }).getByRole('cell').first()).toHaveText('不限');
      }
      await member.goto('/');
      await member.getByRole('button', { name: `编辑 ${bookmark.title}`, exact: true }).click();
      await expect(bookmarkEditor.getByText(/添加标签不限/)).toBeVisible();
      const more = Array.from({ length: 13 }, (_, index) => `Extra tag ${index}`);
      await bookmarkEditor.getByRole('textbox', { name: /标签/ }).fill(more.join(','));
      await bookmarkEditor.getByRole('button', { name: '保存修改', exact: true }).click();
      await expect(bookmarkEditor).toHaveCount(0);
      const finalState: Bootstrap = await (await admin.get('/api/bootstrap')).json();
      expect(finalState.bookmarks.find(item => item.id === bookmark.id)?.tags.length).toBe(15);
    } finally {
      expect((await admin.patch('/api/user-groups/group-level-0', { data: { permissions, quotas } })).ok()).toBeTruthy();
      await memberContext.close();
    }
  });

  test('level-zero permissions grant independent add and pin access and preserve authorship after revocation', async ({ page, context, browser, baseURL }) => {
    const { groups } = await (await admin.get('/api/user-groups')).json();
    const originalPermissions = groups.find((group: { id: string }) => group.id === 'group-level-0').permissions;
    expect((await admin.patch('/api/user-groups/group-level-0', { data: { permissions: [] } })).ok()).toBeTruthy();
    const username = `e2e-member-${Date.now()}`;
    const secondUsername = `e2e-second-${Date.now()}`;
    for (const name of [username, secondUsername]) {
      expect((await admin.post('/api/users', { data: { username: name, password } })).ok()).toBeTruthy();
    }
    await context.addCookies((await admin.storageState()).cookies);
    await page.goto('/');
    await page.getByRole('button', { name: '用户管理', exact: true }).click();
    await page.getByRole('button', { name: '用户组与权限', exact: true }).click();
    await expect(page.getByRole('button', { name: '编辑 0 级', exact: true })).toBeVisible();
    await page.setViewportSize({ width: 320, height: 844 });
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
    await page.setViewportSize({ width: 1440, height: 1000 });

    const memberContext = await browser.newContext({ baseURL });
    const secondMember = await request.newContext({ baseURL });
    try {
      expect((await secondMember.post('/api/auth/login', { data: { username: secondUsername, password } })).ok()).toBeTruthy();
      const member = await memberContext.newPage();
      await member.goto('/');
      await login(member, username);
      await expect(member.getByRole('button', { name: '添加书签', exact: true })).toHaveCount(0);
      await expect(member.getByRole('button', { name: '站点配置', exact: true })).toHaveCount(0);
      await expect(member.getByRole('button', { name: '用户管理', exact: true })).toHaveCount(0);
      const bookmarkInput = { title: 'E2E member authored', url: `https://e2e.example/${username}`, categoryId: 'development' };
      expect((await memberContext.request.post('/api/bookmarks', { data: bookmarkInput })).status()).toBe(403);
      expect((await memberContext.request.get('/api/users')).status()).toBe(403);

      await updateLevelZeroPermissions(page, true, false);
      const secondAllowed: Bootstrap = await (await secondMember.get('/api/bootstrap')).json();
      expect(secondAllowed.user).toMatchObject({ canAddBookmarks: true, canPinBookmarks: false });
      await member.reload();
      await member.getByRole('button', { name: '添加书签', exact: true }).click();
      const editor = member.getByRole('dialog');
      await editor.getByLabel('网站名称').fill(bookmarkInput.title);
      await editor.getByLabel('网站链接').fill(bookmarkInput.url);
      await editor.getByRole('group', { name: '所属文件夹', exact: true }).getByRole('checkbox', { name: '开发工具', exact: true }).check();
      await editor.getByRole('button', { name: '添加书签', exact: true }).click();
      await expect(editor).toHaveCount(0);
      await member.getByRole('textbox', { name: '搜索书签' }).fill(bookmarkInput.title);
      await expect(member.locator('.bookmark-card')).toHaveCount(1);
      await expect(member.locator('.bookmark-card').getByText(`@${username}`, { exact: true })).toBeVisible();
      await expect(member.getByRole('button', { name: `置顶 ${bookmarkInput.title}`, exact: true })).toHaveCount(0);
      await expect(member.getByRole('button', { name: `编辑 ${bookmarkInput.title}`, exact: true })).toHaveCount(0);
      const stored: Bootstrap = await (await admin.get('/api/bootstrap')).json();
      const bookmark = stored.bookmarks.find(item => item.url === bookmarkInput.url)!;
      expect(bookmark.createdBy).toBe(username);

      await updateLevelZeroPermissions(page, true, true);
      const secondPin: Bootstrap = await (await secondMember.get('/api/bootstrap')).json();
      expect(secondPin.user).toMatchObject({ canAddBookmarks: true, canPinBookmarks: true });
      await member.reload();
      await member.getByRole('textbox', { name: '搜索书签' }).fill(bookmarkInput.title);
      await member.getByRole('button', { name: `置顶 ${bookmarkInput.title}`, exact: true }).click();
      await expect(member.locator('.pin-badge')).toHaveCount(1);
      await member.getByRole('button', { name: `取消置顶 ${bookmarkInput.title}`, exact: true }).click();
      await expect(member.locator('.pin-badge')).toHaveCount(0);
      expect((await secondMember.patch(`/api/bookmarks/${bookmark.id}`, { data: { pinned: true } })).ok()).toBeTruthy();
      expect((await secondMember.patch(`/api/bookmarks/${bookmark.id}`, { data: { pinned: false, title: 'Not allowed' } })).status()).toBe(403);

      await updateLevelZeroPermissions(page, false, true);
      const pinOnly: Bootstrap = await (await secondMember.get('/api/bootstrap')).json();
      expect(pinOnly.user).toMatchObject({ canAddBookmarks: false, canPinBookmarks: true });
      await member.reload();
      await member.getByRole('textbox', { name: '搜索书签' }).fill(bookmarkInput.title);
      await expect(member.getByRole('button', { name: '添加书签', exact: true })).toHaveCount(0);
      await expect(member.getByRole('button', { name: `取消置顶 ${bookmarkInput.title}`, exact: true })).toBeVisible();
      await updateLevelZeroPermissions(page, false, false);
      for (const client of [memberContext.request, secondMember]) {
        expect((await client.post('/api/bookmarks', { data: { ...bookmarkInput, url: `${bookmarkInput.url}-revoked` } })).status()).toBe(403);
        expect((await client.patch(`/api/bookmarks/${bookmark.id}`, { data: { pinned: false } })).status()).toBe(403);
        const revoked: Bootstrap = await (await client.get('/api/bootstrap')).json();
        expect(revoked.user).toMatchObject({ canAddBookmarks: false, canPinBookmarks: false });
      }
      await member.evaluate(() => window.dispatchEvent(new Event('focus')));
      await expect(member.getByRole('button', { name: `取消置顶 ${bookmarkInput.title}`, exact: true })).toHaveCount(0);
      await expect(member.locator('.bookmark-card').getByText(`@${username}`, { exact: true })).toBeVisible();
    } finally {
      expect((await admin.patch('/api/user-groups/group-level-0', { data: { permissions: originalPermissions } })).ok()).toBeTruthy();
      await memberContext.close();
      await secondMember.dispose();
    }
  });

  test('user management searches, changes account access, restores sessions and records administrative actions', async ({ page, context, browser, baseURL }) => {
    const username = `e2e-manage-${Date.now()}`;
    const resetPassword = 'bookmark-s-reset-e2e-password';
    await context.addCookies((await admin.storageState()).cookies);
    await page.goto('/');
    await page.getByRole('button', { name: '用户管理', exact: true }).click();
    await expect(page.getByRole('heading', { name: '用户管理', exact: true })).toBeVisible();
    await expect(page.getByRole('switch', { name: '允许用户添加书签', exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: '创建用户', exact: true }).click();
    const create = page.getByRole('dialog', { name: '创建用户', exact: true });
    await create.getByLabel('用户名', { exact: true }).fill(username);
    await create.getByLabel('初始密码', { exact: true }).fill(password);
    await expect(create.getByText('新账号自动加入「0 级」等级组。')).toBeVisible();
    await expect(create.getByRole('checkbox', { checked: true })).toHaveCount(0);
    await create.getByRole('button', { name: '创建账号', exact: true }).click();
    await expect(create).toHaveCount(0);
    const account = accountCard(page, username);
    const accountDialog = page.getByRole('dialog', { name: username, exact: true });
    const openAccount = () => account.getByRole('button', { name: `管理 ${username}`, exact: true }).click();
    await expect(account).toBeVisible();
    const search = page.getByLabel('搜索用户名', { exact: true });
    const groupFilter = page.getByRole('combobox', { name: '筛选用户组', exact: true });
    const registration = page.getByRole('combobox', { name: '注册方式', exact: true });
    const sort = page.getByRole('combobox', { name: '排序', exact: true });
    const filters = page.locator('.users-directory-filters');
    const controlHeights = () => filters.locator('input[type="search"], [role="combobox"]').evaluateAll(
      controls => controls.map(control => control.getBoundingClientRect().height),
    );
    async function chooseFilter(filter: Locator, option: string) {
      await filter.click();
      await page.getByRole('listbox').getByRole('option', { name: option, exact: true }).click();
      await expect(filter).toHaveText(option);
      await expect(filter).toHaveAttribute('aria-expanded', 'false');
    }
    await expect(filters.locator('select')).toHaveCount(0);
    await expect.poll(controlHeights).toEqual([42, 42, 42, 42, 42]);
    await expect(account.locator('.users-registration-method')).toHaveText('管理员创建');
    await chooseFilter(registration, '管理员创建');
    await expect(accountCard(page, 'admin')).toHaveCount(0);
    await chooseFilter(registration, '系统内置');
    await expect(account).toHaveCount(0);
    await expect(accountCard(page, 'admin').locator('.users-registration-method')).toHaveText('系统内置');
    await chooseFilter(registration, '全部方式');
    await sort.press('ArrowDown');
    await expect(sort).toHaveAttribute('aria-expanded', 'true');
    await sort.press('End');
    await sort.press('Escape');
    await expect(sort).toHaveText('用户名');
    await expect(sort).toHaveAttribute('aria-expanded', 'false');
    const sorting = page.waitForResponse(response => {
      const url = new URL(response.url());
      return url.pathname === '/api/users/directory' && url.searchParams.get('sort') === 'login';
    });
    await sort.press('End');
    await sort.press('Enter');
    expect((await sorting).ok()).toBeTruthy();
    await expect(sort).toHaveText('最近登录');
    await search.fill(username);
    await chooseFilter(groupFilter, '0 级');
    await expect(page.locator('article.users-account')).toHaveCount(1);
    await chooseFilter(groupFilter, '管理员');
    await expect(account).toHaveCount(0);
    await chooseFilter(groupFilter, '全部用户组');
    await expect(account).toBeVisible();
    await openAccount();
    await expect(accountDialog.getByText('管理员创建', { exact: true })).toBeVisible();
    await accountDialog.getByRole('button', { name: '编辑用户组', exact: true }).click();
    await accountDialog.getByRole('checkbox', { name: /^管理员/ }).check();
    await saveUserGroups(page);
    await chooseFilter(groupFilter, '管理员');
    await expect(account).toBeVisible();
    await search.fill('');
    const owner = accountCard(page, 'admin');
    await expect(owner.getByRole('button', { name: '查看 admin', exact: true })).toBeVisible();
    await page.setViewportSize({ width: 820, height: 900 });
    await expect.poll(() => page.locator('.users-directory-list').evaluate(list => list.scrollWidth === list.clientWidth)).toBe(true);
    await page.setViewportSize({ width: 320, height: 844 });
    await expect.poll(controlHeights).toEqual([44, 44, 44, 44, 44]);
    await groupFilter.click();
    await expect(page.getByRole('listbox', { name: '筛选用户组' })).toBeVisible();
    await expect(page.getByRole('option', { name: '管理员', exact: true })).toHaveAttribute('aria-selected', 'true');
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
    await search.click();
    await expect(groupFilter).toHaveAttribute('aria-expanded', 'false');
    await page.setViewportSize({ width: 1440, height: 1000 });

    const memberContext = await browser.newContext({ baseURL });
    try {
      expect((await memberContext.request.post('/api/auth/login', { data: { username, password } })).ok()).toBeTruthy();
      const member = await memberContext.newPage();
      await member.goto('/');
      await member.getByRole('button', { name: '用户管理', exact: true }).click();
      const ownAccount = accountCard(member, username);
      await expect(ownAccount.getByRole('button', { name: `查看 ${username}`, exact: true })).toBeVisible();
      await expect(accountCard(member, 'admin').getByRole('button', { name: '查看 admin', exact: true })).toBeVisible();

      await openAccount();
      await accountDialog.getByRole('button', { name: '重置密码', exact: true }).click();
      await accountDialog.getByLabel('新密码', { exact: true }).fill(resetPassword);
      const reset = page.waitForResponse(response => response.url().includes('/api/users/') && response.request().method() === 'PATCH');
      await accountDialog.getByRole('button', { name: '确认重置密码', exact: true }).click();
      expect((await reset).ok()).toBeTruthy();
      expect((await (await memberContext.request.get('/api/bootstrap')).json()).user).toBeNull();
      expect((await memberContext.request.get('/api/users')).status()).toBe(401);
      await member.evaluate(() => window.dispatchEvent(new Event('focus')));
      await expect(member.getByRole('button', { name: '登录', exact: true })).toBeVisible();
      expect((await memberContext.request.post('/api/auth/login', { data: { username, password } })).status()).toBe(401);
      await login(member, username, resetPassword);
      await expect(member.getByRole('button', { name: '用户管理', exact: true })).toBeVisible();

      await chooseFilter(groupFilter, '全部用户组');
      await openAccount();
      await accountDialog.getByRole('button', { name: '编辑用户组', exact: true }).click();
      await accountDialog.getByRole('checkbox', { name: /^管理员/ }).uncheck();
      await saveUserGroups(page);
      await member.evaluate(() => window.dispatchEvent(new Event('focus')));
      await expect(member.getByRole('button', { name: '用户管理', exact: true })).toHaveCount(0);
      await expect(member.getByRole('button', { name: '站点配置', exact: true })).toHaveCount(0);
      await openAccount();
      await accountDialog.getByRole('button', { name: '强制下线', exact: true }).click();
      await accountDialog.getByRole('button', { name: '确认强制下线', exact: true }).click();
      await expect(accountDialog).toHaveCount(0);
      expect((await (await memberContext.request.get('/api/bootstrap')).json()).user).toBeNull();
      expect((await memberContext.request.post('/api/auth/login', { data: { username, password: resetPassword } })).ok()).toBeTruthy();

      await openAccount();
      await accountDialog.getByRole('button', { name: '停用账号', exact: true }).click();
      await accountDialog.getByRole('button', { name: '确认停用账号', exact: true }).click();
      await expect(account).toContainText('已停用');
      expect((await memberContext.request.post('/api/auth/login', { data: { username, password: resetPassword } })).status()).toBe(401);
      const status = page.getByRole('combobox', { name: '账号状态' });
      await chooseFilter(status, '已停用');
      await expect(accountCard(page, 'admin')).toHaveCount(0);
      await openAccount();
      await accountDialog.getByRole('button', { name: '恢复账号', exact: true }).click();
      await accountDialog.getByRole('button', { name: '确认恢复账号', exact: true }).click();
      await expect(account).toHaveCount(0);
      expect((await memberContext.request.post('/api/auth/login', { data: { username, password: resetPassword } })).ok()).toBeTruthy();
      await chooseFilter(status, '全部状态');

      await openAccount();
      await accountDialog.getByRole('button', { name: '删除账号', exact: true }).click();
      const confirm = accountDialog.getByRole('button', { name: '确认删除账号', exact: true });
      await expect(confirm).toBeDisabled();
      await accountDialog.getByLabel('输入用户名以确认删除').fill(username);
      const removed = page.waitForResponse(response => response.url().includes('/api/users/') && response.request().method() === 'DELETE');
      await confirm.click();
      expect((await removed).ok()).toBeTruthy();
      await expect(account).toHaveCount(0);
      expect((await (await memberContext.request.get('/api/bootstrap')).json()).user).toBeNull();
      await member.evaluate(() => window.dispatchEvent(new Event('focus')));
      await expect(member.getByRole('button', { name: '登录', exact: true })).toBeVisible();
      await page.getByRole('button', { name: '管理日志', exact: true }).click();
      const log = page.getByRole('table');
      for (const action of ['创建账号', '停用账号', '恢复账号', '强制下线', '删除账号']) {
        await expect(log.getByRole('row', { name: new RegExp(action + '.*' + username) })).toBeVisible();
      }
    } finally {
      await memberContext.close();
    }
  });

  test('private mode hides content from guests and lets an administrator-created reader sign in', async ({ page, context, browser, baseURL }) => {
    const username = `e2e-reader-${Date.now()}`;
    const created = await admin.post('/api/users', { data: { username, password } });
    expect(created.ok(), await created.text()).toBeTruthy();
    const { user }: { user: User } = await created.json();
    expect(user.role).toBe('user');
    expect(user.canAddBookmarks).toBe(false);
    await context.addCookies((await admin.storageState()).cookies);
    await page.goto('/');
    await page.getByRole('button', { name: '站点配置', exact: true }).click();
    await page.getByRole('button', { name: '访问模式', exact: true }).click();
    const guestContext = await browser.newContext({ baseURL });
    try {
      const guest = await guestContext.newPage();
      await guest.goto('/');
      await expect(guest.locator('.bookmark-card').first()).toBeVisible();

      await page.getByRole('radio', { name: /私人模式/ }).check();
      const saved = page.waitForResponse(response => response.url().endsWith('/api/settings') && response.request().method() === 'PATCH');
      await page.getByRole('button', { name: '保存访问模式', exact: true }).click();
      expect((await saved).ok()).toBeTruthy();
      await expect(page.getByRole('button', { name: '保存访问模式', exact: true })).toBeDisabled();
      await page.reload();
      await page.getByRole('button', { name: '站点配置', exact: true }).click();
      await page.getByRole('button', { name: '访问模式', exact: true }).click();
      await expect(page.getByRole('radio', { name: /私人模式/ })).toBeChecked();

      await guest.reload();
      await expect(guest.locator('.bookmark-card')).toHaveCount(0);
      await expect(guest.getByRole('textbox', { name: '搜索书签' })).toHaveCount(0);
      await expect(guest.getByRole('button', { name: '匿名提交', exact: true })).toHaveCount(0);
      const response = await guestContext.request.get('/api/bootstrap');
      expect(response.status()).toBe(200);
      const hidden: Bootstrap = await response.json();
      expect(hidden).toMatchObject({ siteMode: 'private', canViewContent: false, user: null, bookmarks: [], categories: [], tags: [] });
      expect(hidden.stats).toEqual({ totalBookmarks: 0, totalCategories: 0, totalClicks: 0 });

      await login(guest, username);
      await expect(guest.locator('.bookmark-card').first()).toBeVisible();
      await expect(guest.getByRole('button', { name: '添加书签', exact: true })).toHaveCount(0);
      await expect(guest.getByRole('button', { name: '站点配置', exact: true })).toHaveCount(0);
      const visible: Bootstrap = await (await guestContext.request.get('/api/bootstrap')).json();
      expect(visible.canViewContent).toBe(true);
      expect(visible.user?.username).toBe(username);
      expect(visible.bookmarks.length).toBeGreaterThan(0);

      await guest.getByRole('button', { name: '退出', exact: true }).click();
      await expect(guest.locator('.bookmark-card')).toHaveCount(0);
      await page.getByRole('radio', { name: /公开模式/ }).check();
      const publicSaved = page.waitForResponse(response => response.url().endsWith('/api/settings') && response.request().method() === 'PATCH');
      await page.getByRole('button', { name: '保存访问模式', exact: true }).click();
      expect((await publicSaved).ok()).toBeTruthy();
      await guest.reload();
      await expect(guest.locator('.bookmark-card').first()).toBeVisible();
    } finally {
      await guestContext.close();
    }
  });
});
