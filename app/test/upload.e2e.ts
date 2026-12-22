import { writeFile } from 'node:fs/promises';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { signIn, signInPage } from './support/sign-in';

const MIB = 1024 * 1024;

/** A file on disk: Playwright takes at most 50 MB from memory. */
async function videoFile(testInfo: TestInfo, bytes: number) {
  const path = testInfo.outputPath('video.mp4');
  await writeFile(path, Buffer.alloc(bytes, 'video'));
  return path;
}

async function chooseVideo(page: Page, path: string) {
  await signIn(page);
  await page.goto('/upload');
  await page.getByLabel('Video file').setInputFiles(path);
}

const pressUpload = (page: Page) =>
  page.getByRole('button', { name: 'Upload', exact: true }).click();

test('AC-1: signed out, opening /upload lands on /sign-in', async ({
  page,
}) => {
  await page.goto('/upload');
  await expect(page).toHaveURL(signInPage);
});

test('UP-8: on a slow connection, the MB sent changes at least every 5 s', async ({
  page,
}, testInfo) => {
  test.setTimeout(90_000);
  await chooseVideo(page, await videoFile(testInfo, 15_000_000));
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: 0,
    downloadThroughput: -1,
    uploadThroughput: 1_000_000, // bytes per second: about 15 s in all
  });
  await pressUpload(page);
  await expect(page.getByRole('progressbar')).toBeVisible();

  const startedAt = Date.now();
  let changedAt = startedAt;
  let shown: string | undefined;
  for (;;) {
    const text = await page.getByRole('main').innerText();
    const sent = /([\d.]+) MB of/.exec(text)?.[1];
    if (sent !== shown) {
      shown = sent;
      changedAt = Date.now();
    }
    // All sent, or already past the progress bar.
    if (sent === undefined || sent === '15.0') break;
    expect(Date.now() - changedAt).toBeLessThan(5000);
    await page.waitForTimeout(100);
  }

  expect(changedAt - startedAt).toBeGreaterThan(10_000);
  await expect(page.getByText('Upload complete')).toBeVisible();
});

test('UP-5: an interrupted upload resumes after a reload, sending only the missing parts', async ({
  page,
}, testInfo) => {
  test.setTimeout(90_000);
  const path = await videoFile(testInfo, 65 * MIB); // 3 parts
  const parts23 = /[?&]partNumber=[23](&|$)/;
  await page.route(parts23, (route) => route.abort());
  await chooseVideo(page, path);
  await pressUpload(page);
  // Each part is retried after 1, 2 and 4 s first.
  await expect(page.getByText('The upload was interrupted.')).toBeVisible({
    timeout: 30_000,
  });

  await page.unroute(parts23);
  await page.reload();
  const sent: number[] = [];
  page.on('request', (request) => {
    if (request.method() === 'PUT')
      sent.push(Number(new URL(request.url()).searchParams.get('partNumber')));
  });
  await page.getByLabel('Choose the same file to continue').setInputFiles(path);

  await expect(page.getByText('Upload complete')).toBeVisible({
    timeout: 30_000,
  });
  expect(sent.sort((a, b) => a - b)).toEqual([2, 3]);
});

test('UP-5: Back and Forward return to the upload that was started, not to an empty form', async ({
  page,
}, testInfo) => {
  test.setTimeout(60_000);
  const path = await videoFile(testInfo, MIB);
  const parts = /[?&]partNumber=/;
  await page.route(parts, (route) => route.abort());
  await signIn(page);
  await page.goto('/');
  // Links, not page loads: only then does Next restore the page it rendered.
  const uploadLink = page.getByRole('link', { name: 'Upload video' });
  await uploadLink.click();
  await page.getByLabel('Video file').setInputFiles(path);
  await pressUpload(page);
  await expect(page.getByText('The upload was interrupted.')).toBeVisible({
    timeout: 30_000,
  });

  await page.goBack();
  await expect(uploadLink).toBeVisible();
  await page.goForward();
  const sameFile = page.getByLabel('Choose the same file to continue');
  await expect(sameFile).toBeVisible();

  await page.unroute(parts);
  await sameFile.setInputFiles(path);
  await expect(page.getByText('Upload complete')).toBeVisible();
  await page.getByRole('link', { name: 'Back to library' }).click();
  await expect(uploadLink).toBeVisible();
  await page.goBack();
  await expect(page.getByText('This upload is already finished')).toBeVisible();
});

test('UP-5: going back to the library while uploading asks first, and the upload can be resumed', async ({
  page,
}, testInfo) => {
  test.setTimeout(60_000);
  const path = await videoFile(testInfo, MIB);
  // Never answered, so the upload stays in progress.
  await page.route(/[?&]partNumber=/, () => {});
  await chooseVideo(page, path);
  await pressUpload(page);
  const progress = page.getByRole('progressbar');
  await expect(progress).toBeVisible();
  const id = new URL(page.url()).searchParams.get('video');
  const back = page.getByRole('link', { name: 'Back to library' });

  page.once('dialog', (dialog) => void dialog.dismiss());
  await back.click();
  await expect(progress).toBeVisible();

  page.once('dialog', (dialog) => void dialog.accept());
  await back.click();
  await expect(page.getByRole('heading', { name: 'Library' })).toBeVisible();
  await page.locator(`a[href="/upload?video=${id}"]`).click();
  await expect(
    page.getByLabel('Choose the same file to continue'),
  ).toBeVisible();
});
