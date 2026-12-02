import { expect, test } from '@playwright/test';
import { fixtureCookies } from './session';

test('visitor can find bookmarks, follow a link and see its persisted click count', async ({ page, context }) => {
  await context.route('https://github.com/**', route => route.fulfill({ body: 'Example external site' }));
  const home = await page.goto('/');
  expect(home?.headers()['content-security-policy']).toContain("script-src 'self'");
  expect(home?.headers()['x-frame-options']).toBe('DENY');
  await expect(page.locator('.bookmark-card')).toHaveCount(21);
  await page.getByRole('button', { name: /开发工具/ }).first().click();
  await expect(page.locator('.bookmark-card')).toHaveCount(4);
  await page.getByRole('textbox', { name: '搜索书签' }).fill('GitHub');
  await expect(page.locator('.bookmark-card')).toHaveCount(1);
  const before = await page.locator('.click-count').getAttribute('title');
  const details = page.getByRole('dialog', { name: 'GitHub' });
  await page.getByRole('link', { name: '查看 GitHub 的详情' }).click();
  await expect(details).toBeVisible();
  await expect(page.locator('.click-count')).toHaveAttribute('title', before!);
  const popupPromise = page.waitForEvent('popup');
  await details.getByRole('link', { name: '打开 GitHub（新标签页）' }).click();
  const popup = await popupPromise;
  await expect(page.locator('.click-count')).not.toHaveAttribute('title', before!);
  const after = await page.locator('.click-count').getAttribute('title');
  await popup.close();
  await page.reload();
  await page.getByRole('textbox', { name: '搜索书签' }).fill('GitHub');
  await expect(page.locator('.click-count')).toHaveAttribute('title', after!);
  await page.getByRole('textbox', { name: '搜索书签' }).fill('no-such-bookmark-123');
  await expect(page.getByText('还没有找到相关收藏')).toBeVisible();
});

test('today spotlight randomly picks a tied leader and falls back to visible bookmarks with no visits', async ({ page }) => {
  let leaders = ['mdn', 'vercel'];
  await page.route('**/api/bootstrap', async route => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...await response.json(), spotlightBookmarkIds: leaders } });
  });
  await page.addInitScript(() => {
    Math.random = () => new URLSearchParams(location.search).get('pick') === 'last' ? 0.99 : 0;
  });
  const spotlight = page.getByRole('link', { name: /今日灵感/ });
  await page.goto('/');
  await expect(spotlight).toHaveAttribute('href', 'https://developer.mozilla.org/zh-CN/');
  await page.goto('/?pick=last');
  await expect(spotlight).toHaveAttribute('href', 'https://vercel.com');
  leaders = [];
  await page.goto('/');
  await expect(spotlight).toHaveAttribute('href', 'https://www.awwwards.com');
});

test('card voting switches or cancels a vote and re-ranks bookmarks without opening details', async ({ page, context, baseURL }) => {
  await context.addCookies(fixtureCookies(baseURL));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?folder=development');
  const card = page.locator('.bookmark-card').filter({ has: page.getByRole('heading', { name: 'MDN Web Docs', exact: true }) });
  const titles = page.locator('.bookmark-card h3');
  await expect(titles).toHaveText(['GitHub', 'Vercel', 'MDN Web Docs', 'Stack Overflow']);
  const like = card.getByRole('button', { name: /给 MDN Web Docs 点赞/ });
  const dislike = card.getByRole('button', { name: /给 MDN Web Docs 点踩/ });
  const votes = (await card.getByRole('group', { name: 'MDN Web Docs 的赞踩' }).boundingBox())!;
  const clicks = (await card.locator('.click-count').boundingBox())!;
  expect(votes.x + votes.width).toBeLessThan(clicks.x);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);

  await like.click();
  await expect(like).toHaveAttribute('aria-pressed', 'true');
  await expect(like).toHaveAccessibleName(/1 个赞/);
  await expect(titles).toHaveText(['GitHub', 'MDN Web Docs', 'Vercel', 'Stack Overflow']);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await dislike.click();
  await expect(like).toHaveAttribute('aria-pressed', 'false');
  await expect(dislike).toHaveAttribute('aria-pressed', 'true');
  await expect(dislike).toHaveAccessibleName(/1 个踩/);
  await expect(titles).toHaveText(['GitHub', 'Vercel', 'Stack Overflow', 'MDN Web Docs']);

  await page.reload();
  await expect(dislike).toHaveAttribute('aria-pressed', 'true');
  await dislike.click();
  await expect(dislike).toHaveAttribute('aria-pressed', 'false');
  await expect(dislike).toHaveAccessibleName(/0 个踩/);
  await expect(titles).toHaveText(['GitHub', 'Vercel', 'MDN Web Docs', 'Stack Overflow']);
  await like.click();
  await expect(like).toHaveAttribute('aria-pressed', 'true');
  await like.click();
  await expect(like).toHaveAttribute('aria-pressed', 'false');
});

test('bookmark details display the snapshot and let visitors sign in to join the discussion', async ({ page, browser, baseURL }) => {
  await page.route('**/api/bootstrap', async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...await response.json(), bookmarkSnapshotsEnabled: true } });
  });
  await page.route('**/api/bookmarks/github/snapshot', (route) => route.fulfill({
    contentType: 'image/svg+xml',
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="750"><rect width="1200" height="750" fill="#527848"/></svg>',
  }));
  await page.goto('/');
  const card = page.locator('.bookmark-card').filter({ has: page.getByRole('heading', { name: 'GitHub', exact: true }) });
  await card.locator('.card-top').click();
  const detail = page.getByRole('dialog', { name: 'GitHub', exact: true });
  await expect(detail.getByRole('img', { name: 'GitHub 的网页快照' })).toBeVisible();
  await expect(detail.locator('.bookmark-detail-tags .bookmark-tag').first()).toBeVisible();
  await expect(detail.locator('.bookmark-detail-section').filter({ has: page.getByRole('heading', { name: '简介' }) }))
    .toContainText((await card.locator('.bookmark-description').innerText()).trim());
  await expect(detail.getByRole('heading', { name: '贡献者' })).toBeVisible();
  const signIn = detail.getByRole('button', { name: '登录后发表评论' });
  await signIn.click();
  const login = page.getByRole('dialog', { name: '登录收藏馆' });
  await expect(login.getByLabel('用户名', { exact: true })).toBeFocused();
  await login.getByRole('button', { name: '关闭弹窗' }).click();
  await expect(detail).toBeVisible();
  await signIn.click();
  await login.getByLabel('用户名', { exact: true }).fill('admin');
  await login.getByLabel('密码', { exact: true }).fill('bookmark-s-e2e-password');
  await login.getByRole('button', { name: '登录', exact: true }).click();
  await detail.getByRole('textbox', { name: '发表评论' }).fill('这条评论来自浏览器测试。');
  await detail.getByRole('button', { name: '发布评论' }).click();
  await expect(detail.getByText('这条评论来自浏览器测试。')).toBeVisible();
  await expect(detail.getByText(/本书签已评论 1 条 · 不限数量/)).toBeVisible();
  await expect(detail.getByRole('textbox', { name: '发表评论' })).toBeEnabled();
  const commentText = detail.locator('.bookmark-detail-comment .bookmark-detail-text');
  const older = detail.locator('.bookmark-detail-comment').filter({ hasText: '这条评论来自浏览器测试。' });
  const profile = await page.request.post('/api/users', { data: { username: 'comment-member', password: 'comment-member-test-password' } });
  expect(profile.status()).toBe(201);
  const { user } = await profile.json();
  const second = await browser.newContext({ baseURL, storageState: { cookies: fixtureCookies(baseURL, user), origins: [] } });
  try {
    expect((await second.request.post('/api/bookmarks/github/comments', { data: { body: '这条评论稍晚发布。' } })).status()).toBe(201);
    expect((await second.request.post('/api/bookmarks/github/comments', { data: { body: '已达上限' } })).status()).toBe(409);
  } finally {
    await second.close();
  }
  await detail.getByRole('button', { name: '关闭弹窗' }).click();
  await page.getByRole('link', { name: '查看 GitHub 的详情' }).click();
  await expect(commentText).toHaveText(['这条评论稍晚发布。', '这条评论来自浏览器测试。']);
  const like = older.getByRole('button', { name: '点赞，0 个赞' });
  const positions = await older.evaluate((row) => {
    const vote = row.querySelector(".bookmark-comment-like")!.getBoundingClientRect();
    const remove = row.querySelector(".delete-icon")!.getBoundingClientRect();
    return { voteRight: vote.right, removeLeft: remove.left, topDifference: vote.top - remove.top, heightDifference: vote.height - remove.height };
  });
  expect(positions.voteRight).toBeLessThan(positions.removeLeft);
  expect(positions.topDifference).toBeCloseTo(0);
  expect(positions.heightDifference).toBeCloseTo(0);
  await like.click();
  await expect(older.getByRole('button', { name: '点赞，1 个赞' })).toHaveAttribute('aria-pressed', 'true');
  await expect(commentText).toHaveText(['这条评论来自浏览器测试。', '这条评论稍晚发布。']);

  await page.reload();
  await page.getByRole('link', { name: '查看 GitHub 的详情' }).focus();
  await page.keyboard.press('Enter');
  await expect(older.getByRole('button', { name: '点赞，1 个赞' })).toHaveAttribute('aria-pressed', 'true');
  await older.getByRole('button', { name: '点赞，1 个赞' }).click();
  await expect(older.getByRole('button', { name: '点赞，0 个赞' })).toHaveAttribute('aria-pressed', 'false');
  await expect(commentText).toHaveText(['这条评论稍晚发布。', '这条评论来自浏览器测试。']);
  await older.getByRole('button', { name: '删除 @admin 的评论' }).click();
  await expect(detail.getByText('这条评论来自浏览器测试。')).toHaveCount(0);
  await detail.getByRole('button', { name: '删除 @comment-member 的评论' }).click();
  await expect(commentText).toHaveCount(0);
  await expect(detail.getByRole('textbox', { name: '发表评论' })).toBeEnabled();
  expect((await page.request.delete('/api/users/' + user.id)).ok()).toBeTruthy();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('link', { name: '查看 GitHub 的详情' })).toBeFocused();
});

test('the level page shows quotas and refreshes progress from the sidebar', async ({ page, context, baseURL }) => {
  await context.addCookies(fixtureCookies(baseURL));
  let progress = { level: 0, approvedSites: 2, commentLikes: 1, favoriteCount: 9 };
  await page.route('**/api/bootstrap', async route => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...await response.json(), levelProgress: progress } });
  });
  await page.goto('/');
  const entry = page.getByRole('button', { name: '等级与权限', exact: true });
  await entry.click();
  await expect(page.getByRole('heading', { name: '等级与权限', exact: true })).toBeVisible();
  await expect(page.getByRole('row', { name: /4 级/ })).toHaveCount(0);
  await expect(page.getByRole('progressbar', { name: '升到 1 级：书签通过审核' })).toHaveAttribute('value', '2');
  await expect(page.getByRole('progressbar', { name: '升到 3 级：书签通过审核' })).toHaveAttribute('max', '10');
  await expect(page.getByText('累计通过审核 2 条书签', { exact: false })).toBeVisible();
  await expect(page.locator('.levels-overview')).toContainText('9 / 10 个');
  progress = { level: 1, approvedSites: 3, commentLikes: 1, favoriteCount: 9 };
  await page.getByRole('button', { name: '刷新升级进度' }).click();
  await expect(page.getByRole('progressbar', { name: '升到 2 级：评论收到的赞' })).toHaveAttribute('value', '1');
  await expect(page.locator('.levels-overview')).toContainText('9 / 100 个');
  await expect(entry).toContainText('1 级');
  await page.setViewportSize({ width: 320, height: 844 });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await page.getByRole('button', { name: '提交书签', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
});

test('the administrator sees level four and can select its user-group permission', async ({ page, context, baseURL }) => {
  await context.addCookies(fixtureCookies(baseURL));
  await page.goto('/?view=levels');
  await expect(page.locator('.levels-overview')).toContainText('4 级');
  await expect(page.getByRole('row', { name: /4 级.*不限.*不限/ })).toBeVisible();
  await expect(page.getByRole('heading', { name: '升级进度', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: '用户管理', exact: true }).click();
  await page.getByRole('button', { name: '用户组与权限', exact: true }).click();
  await page.getByRole('button', { name: '创建用户组', exact: true }).click();
  await expect(page.getByRole('checkbox', { name: '4 级 · 评论和个人收藏不限', exact: true })).toBeEnabled();
});

test('user management lists automatic level groups and edits their permissions independently', async ({ page, context, baseURL }) => {
  await context.addCookies(fixtureCookies(baseURL));
  const username = 'level-group-browser-member';
  const created = await page.request.post('/api/users', { data: { username, password: 'level-group-fixture-password' } });
  expect(created.status()).toBe(201);
  const { user } = await created.json();
  const levelGroupPath = '/api/user-groups/group-level-1';
  const { groups } = await (await page.request.get('/api/user-groups')).json();
  const { permissions } = groups.find((group: { id: string }) => group.id === 'group-level-1');
  try {
    await page.goto('/?view=users');
    await page.getByRole('button', { name: '用户组与权限' }).click();
    for (let level = 0; level <= 4; level++) {
      await expect(page.getByRole('button', { name: `查看 ${level} 级 的成员`, exact: true })).toBeVisible();
    }
    await page.getByRole('button', { name: '编辑 1 级', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: '编辑 1 级' });
    await dialog.getByRole('checkbox', { name: '置顶文件夹书签', exact: true }).check();
    const saving = page.waitForResponse(response => new URL(response.url()).pathname === levelGroupPath && response.request().method() === 'PATCH');
    await dialog.getByRole('button', { name: '保存用户组' }).click();
    expect((await (await saving).json()).group.permissions).toContain('pin_category_bookmarks');
    await expect(dialog).toHaveCount(0);

    await page.getByRole('button', { name: '查看 0 级 的成员', exact: true }).click();
    await expect(page.getByLabel('筛选用户组')).toHaveValue('group-level-0');
    await page.getByRole('button', { name: `管理 ${username}`, exact: true }).click();
    const account = page.getByRole('dialog', { name: username, exact: true });
    await account.getByRole('button', { name: '编辑用户组', exact: true }).click();
    await expect(account.getByText('等级组「0 级」随升级自动调整。')).toBeVisible();
    await expect(account.getByRole('checkbox', { name: /0 级/ })).toHaveCount(0);
  } finally {
    expect((await page.request.patch(levelGroupPath, { data: { permissions } })).ok()).toBe(true);
    expect((await page.request.delete(`/api/users/${user.id}`)).ok()).toBe(true);
  }
});

test('recommendation, approval, folder creation and bookmark management work end to end', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/');
  await page.getByRole('button', { name: '分享一个好网站', exact: true }).click();
  await page.getByLabel('网站名称').fill('E2E 推荐网站');
  await page.getByLabel('网站链接').fill('https://example.org/bookmark-s-recommendation');
  await page.getByLabel('一句话介绍', { exact: false }).fill('来自游客的有用发现');
  await page.getByRole('button', { name: '提交分享', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('.bookmark-card')).toHaveCount(21);

  await page.getByRole('button', { name: '登录', exact: true }).click();
  const login = page.getByRole('dialog', { name: '登录收藏馆' });
  await expect(login.getByRole('heading', { name: '其他登录方式' })).toHaveCount(0);
  await login.getByLabel('用户名', { exact: true }).fill('admin');
  const password = login.getByLabel('密码', { exact: true });
  await password.fill('incorrect-password');
  await expect(password).toHaveAttribute('type', 'password');
  await login.getByRole('button', { name: '显示密码' }).click();
  await expect(password).toHaveAttribute('type', 'text');
  await login.getByRole('button', { name: '隐藏密码' }).click();
  await expect(password).toHaveAttribute('type', 'password');
  await expect(password).toHaveValue('incorrect-password');
  await login.getByRole('button', { name: '登录', exact: true }).click();
  await expect(login.getByRole('alert')).toContainText('用户名或密码不正确');
  await password.fill('bookmark-s-e2e-password');
  await expect(login.getByRole('alert')).toHaveCount(0);
  await password.press('Enter');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button', { name: /分享收件箱/ }).click();
  await expect(page.getByRole('link', { name: 'E2E 推荐网站' })).toBeVisible();
  await page.getByRole('button', { name: '通过并编辑', exact: true }).click();
  const review = page.getByRole('dialog', { name: '编辑分享书签', exact: true });
  await expect(review.getByLabel('网站名称', { exact: true })).toHaveValue('E2E 推荐网站');
  await review.getByRole('button', { name: '通过并保存', exact: true }).click();
  await expect(page.getByText('暂时没有待审核的分享')).toBeVisible();
  await page.getByRole('button', { name: '关闭弹窗' }).click();

  await page.getByRole('textbox', { name: '搜索书签' }).fill('E2E 推荐网站');
  await expect(page.locator('.bookmark-card')).toHaveCount(1);
  await page.getByRole('button', { name: '置顶 E2E 推荐网站', exact: true }).click();
  await expect(page.locator('.bookmark-card .pin-badge')).toBeVisible();
  await page.reload();
  await expect(page.getByRole('button', { name: '添加书签', exact: true })).toBeVisible();
  await page.getByRole('textbox', { name: '搜索书签' }).fill('E2E 推荐网站');
  await expect(page.locator('.pin-badge')).toHaveCount(1);
  await page.getByRole('button', { name: '编辑 E2E 推荐网站' }).click();
  await page.getByLabel('网站名称').fill('E2E 已编辑网站');
  await page.getByRole('button', { name: '保存修改' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('textbox', { name: '搜索书签' }).fill('E2E 已编辑网站');
  await expect(page.locator('.bookmark-card')).toHaveCount(1);

  await page.getByRole('button', { name: '新建文件夹', exact: true }).click();
  await page.getByLabel('文件夹名称').fill('测试文件夹');
  await page.getByLabel('文件夹颜色').selectOption({ label: '晴空蓝' });
  await page.getByRole('searchbox', { name: '搜索图标' }).fill('database');
  await page.getByRole('searchbox', { name: '搜索图标' }).press('Enter');
  await expect(page.getByRole('dialog')).toHaveCount(1);
  await page.getByRole('radio', { name: '数据库', exact: true }).check();
  await page.getByRole('searchbox', { name: '搜索图标' }).fill('没有这个图标');
  await expect(page.getByText('已选：数据库', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '创建文件夹' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('.category-nav [data-folder-icon="Database"]')).toHaveCount(1);
  await expect(page.locator('.category-nav [data-folder-icon="Database"]')).toHaveCSS('color', 'rgb(86, 137, 189)');
  await page.reload();
  await expect(page.locator('.category-nav [data-folder-icon="Database"]')).toHaveCount(1);
  await page.getByRole('button', { name: /测试文件夹/ }).first().click();
  await page.getByRole('textbox', { name: '搜索书签' }).fill('');
  await page.getByRole('button', { name: '添加书签', exact: true }).click();
  await page.getByLabel('网站名称').fill('E2E 管理员收藏');
  await page.getByLabel('网站链接').fill('https://example.org/bookmark-s-admin');
  await page.getByRole('dialog').getByRole('button', { name: '添加书签', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('link', { name: '查看 E2E 管理员收藏 的详情' })).toBeVisible();
  await page.getByRole('button', { name: '删除 E2E 管理员收藏' }).click();
  await page.getByRole('button', { name: '确认删除' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('.bookmark-card')).toHaveCount(0);
  await page.getByRole('button', { name: '退出', exact: true }).click();
  await expect(page.getByRole('button', { name: '登录', exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});

test('mobile drawer and share dialog remain accessible without page overflow', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await expect(page.locator('.bookmark-card').first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await page.getByRole('button', { name: '展开导航' }).click();
  await page.getByRole('button', { name: '分享一个好网站', exact: true }).click();
  await expect(page.getByRole('dialog', { name: '分享一个好网站' })).toBeVisible();
  await expect(page.getByLabel('网站名称')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.locator('.modal-dialog')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: '展开导航' })).toBeFocused();
  expect(await page.evaluate(() => document.body.style.overflow)).not.toBe('hidden');
});

test('mobile sign-in renders advertised providers and keeps the form available after a failed attempt', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 560 });
  await page.route('**/api/bootstrap', async (route) => {
    const response = await route.fetch();
    const loginProviders = [{ id: 'test-provider', name: '测试身份服务' }];
    await route.fulfill({ response, json: { ...await response.json(), loginProviders } });
  });
  let releaseLogin!: () => void;
  const pending = new Promise<void>((resolve) => { releaseLogin = resolve; });
  await page.route('**/api/auth/login', async (route) => {
    await pending;
    await route.fulfill({ status: 401, json: { error: '用户名或密码不正确' } });
  });
  await page.goto('/');
  const opener = page.getByRole('button', { name: '登录', exact: true });
  await opener.click();
  const dialog = page.getByRole('dialog', { name: '登录收藏馆' });
  const provider = dialog.getByRole('link', { name: '使用 测试身份服务 登录' });
  const providerPath = '/api/auth/external/start?provider=test-provider';
  await expect(provider).toHaveAttribute('href', providerPath);
  expect(await dialog.evaluate((element) => element.scrollWidth === element.clientWidth)).toBe(true);
  await dialog.getByLabel('用户名', { exact: true }).fill('tester');
  await dialog.getByLabel('密码', { exact: true }).fill('test-password');
  try {
    await dialog.getByRole('button', { name: '登录', exact: true }).click();
    await expect(dialog.getByRole('button', { name: '登录中…' })).toBeDisabled();
    await expect(provider).toBeDisabled();
    await expect(provider).not.toHaveAttribute('href');
    await page.keyboard.press('Escape');
    await expect(dialog).toBeVisible();
  } finally {
    releaseLogin();
  }
  await expect(dialog.getByRole('alert')).toContainText('用户名或密码不正确');
  await expect(provider).toHaveAttribute('href', providerPath);
  await page.keyboard.press('Escape');
  await expect(opener).toBeFocused();

  await opener.click();
  await page.route(`**${providerPath}`, (route) => route.fulfill({ body: 'Test provider start' }));
  await provider.click();
  await expect(page).toHaveURL((url) => url.pathname + url.search === providerPath);
});

test('Linux DO returns users to their bookmark and reopens login with a retry message after canceling', async ({ page }) => {
  await page.route('**/api/bootstrap', async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...await response.json(), loginProviders: [{ id: 'linuxdo', name: 'Linux DO' }] } });
  });
  await page.route((url) => url.pathname === '/api/auth/external/start', (route) => {
    const params = new URL(route.request().url()).searchParams;
    expect(params.get('provider')).toBe('linuxdo');
    expect(params.get('bookmark')).toBe('github');
    return route.fulfill({ status: 303, headers: { Location: '/?linuxdo=cancelled&loginBookmark=github' } });
  });
  await page.goto('/');
  await page.getByRole('link', { name: '查看 GitHub 的详情' }).click();
  const detail = page.getByRole('dialog', { name: 'GitHub', exact: true });
  await detail.getByRole('button', { name: '登录后发表评论' }).click();
  const login = page.getByRole('dialog', { name: '登录收藏馆' });
  await login.getByRole('link', { name: '使用 Linux DO 登录' }).click();
  await expect(login.getByRole('alert')).toContainText('已取消 Linux DO 授权');
  await expect(page).toHaveURL((url) => !url.searchParams.has('linuxdo') && !url.searchParams.has('loginBookmark'));
  await login.getByRole('button', { name: '关闭弹窗' }).click();
  await expect(detail).toBeVisible();

  const session = await page.request.post('/api/auth/login', { data: { username: 'admin', password: 'bookmark-s-e2e-password' } });
  expect(session.ok()).toBe(true);
  await page.goto('/?linuxdo=success&loginBookmark=github');
  await expect(detail.getByRole('textbox', { name: '发表评论' })).toBeVisible();
  await expect(page).toHaveURL((url) => !url.searchParams.has('linuxdo') && !url.searchParams.has('loginBookmark'));
});

test('site settings manage Linux DO sign-in and signup independently', async ({ page }) => {
  const session = await page.request.post('/api/auth/login', { data: { username: 'admin', password: 'bookmark-s-e2e-password' } });
  expect(session.ok()).toBe(true);
  const endpoint = '/api/settings/auth';
  const original = await (await page.request.get(endpoint)).json();
  const section = page.getByRole('region', { name: '登录与注册' });
  const open = section.getByRole('button', { name: '登录与注册' });
  const signIn = section.getByRole('switch', { name: 'Linux DO 登录' });
  const signup = section.getByRole('switch', { name: 'Linux DO 注册' });
  try {
    expect((await page.request.patch(endpoint, { data: { loginEnabled: true, signupEnabled: true } })).ok()).toBe(true);
    await page.goto('/?view=settings');
    await open.click();
    await expect(signup).toHaveAccessibleDescription(/Linux DO 论坛中 @ 后面的名字/);
    await expect(signIn).toBeChecked();
    await expect(signup).toBeChecked();
    await signup.click();
    await expect(signup).not.toBeChecked();
    await expect(signIn).toBeEnabled();
    await expect(signIn).toBeChecked();
    await signIn.click();
    await expect(signIn).not.toBeChecked();
    await page.reload();
    await open.click();
    await expect(signIn).not.toBeChecked();
    await expect(signup).not.toBeChecked();
  } finally {
    const { loginEnabled, signupEnabled } = original;
    expect((await page.request.patch(endpoint, { data: { loginEnabled, signupEnabled } })).ok()).toBe(true);
  }
});

test('public access settings can block new registrations without switching the site to private', async ({ page, browser }) => {
  const session = await page.request.post('/api/auth/login', { data: { username: 'admin', password: 'bookmark-s-e2e-password' } });
  expect(session.ok()).toBe(true);
  const endpoint = '/api/settings';
  const { siteMode, registrationDisabled } = await (await page.request.get(endpoint)).json();
  const access = page.getByRole('region', { name: '访问模式' });
  const registration = access.getByRole('switch', { name: '禁止新用户注册' });
  const openAccess = access.getByRole('button', { name: '访问模式', exact: true });
  try {
    expect((await page.request.patch(endpoint, { data: { siteMode: 'public', registrationDisabled: false } })).ok()).toBe(true);
    await page.goto('/?view=settings');
    await openAccess.click();
    await expect(registration).not.toBeChecked();
    await registration.click();
    await expect(page.getByRole('status')).toContainText('已禁止新用户注册');
    expect(await (await page.request.get(endpoint)).json()).toMatchObject({ siteMode: 'public', registrationDisabled: true });

    await page.reload();
    await openAccess.click();
    await expect(registration).toBeChecked();
    await page.getByRole('button', { name: '登录与注册' }).click();
    await expect(page.getByText('「访问模式」已禁止新用户注册。')).toBeVisible();

    const guest = await browser.newPage();
    try {
      await guest.goto(page.url().split('?')[0]);
      await expect(guest.locator('.bookmark-card').first()).toBeVisible();
      await expect(guest.getByRole('button', { name: '登录', exact: true })).toBeVisible();
    } finally { await guest.close(); }
  } finally {
    expect((await page.request.patch(endpoint, { data: { siteMode, registrationDisabled } })).ok()).toBe(true);
  }
});
