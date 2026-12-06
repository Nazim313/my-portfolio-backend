// Optional second-review matrix. Uses the isolated workflow server and session.
import assert from 'node:assert/strict';
import path from 'node:path';

async function shot(page, shots, name) {
  await page.waitForTimeout(450);
  assert.ok(await page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth));
  await page.screenshot({ path: path.join(shots,`${name}.png`) });
}

async function theme(page, mode) {
  const label = mode === 'light' ? 'Switch to light mode' : 'Switch to dark mode';
  const button = page.getByRole('button',{ name: label,exact: true });
  if (await button.count()) await button.click();
  await page.waitForTimeout(400);
}

export async function reviewPublic({ page,ready,shots,origin }) {
  const data = (await (await page.request.get(`${origin}/api/v1/portfolio`)).json()).data;
  for (const width of [390,768,1440]) {
    await page.setViewportSize({ width,height: 900 });
    for (const mode of ['dark','light']) {
      await ready('/');await page.getByRole('link',{ name: 'View work',exact: true }).waitFor();
      await theme(page,mode);
      const title = await page.title();
      await ready('/');
      await page.getByRole('button',{ name: mode === 'light' ? 'Switch to dark mode' : 'Switch to light mode',exact: true }).waitFor();
      assert.equal(await page.title(),title,'Reload preserves page metadata and theme');
      await shot(page,shots,`${mode}-${width}-home`);
      if (width === 1440) {
        await page.getByRole('link',{ name: 'View work',exact: true }).click();
        await page.mouse.move(10,10);
        const link = page.locator('.card h3 a[href^="/projects/"]').first();
        const before = await link.evaluate(element => globalThis.getComputedStyle(element).color);
        await link.hover();
        const after = await link.evaluate(element => globalThis.getComputedStyle(element).color);
        assert.notEqual(after,before,'Project links provide a visible hover cue');
        await shot(page,shots,`${mode}-${width}-project-hover`);
      }
      if (width <= 820) {
        await page.locator('.mobile-menu > summary').click();
        assert.equal(await page.locator('.mobile-menu').evaluate(element => element.open),true);
        await shot(page,shots,`${mode}-${width}-section-menu`);
        await page.getByRole('navigation',{ name: 'Mobile navigation',exact: true }).getByRole('link',{ name: 'Contact',exact: true }).click();
        assert.equal(await page.locator('.mobile-menu').evaluate(element => element.open),false);
      } else await page.getByRole('navigation',{ name: 'Main navigation',exact: true }).getByRole('link',{ name: 'Contact',exact: true }).click();
      await page.waitForTimeout(650);await shot(page,shots,`${mode}-${width}-contact`);
      // Walk the actual HTML document with overlapping screenshots.
      await ready('/');await page.getByRole('link',{ name: 'View work',exact: true }).waitFor();
      const maxScroll = await page.evaluate(() => Math.max(0,globalThis.document.documentElement.scrollHeight-globalThis.innerHeight));
      for (let offset = 0;offset < maxScroll+700;offset += 700) {
        await page.evaluate(top => globalThis.scrollTo(0,top),Math.min(offset,maxScroll));
        await shot(page,shots,`${mode}-${width}-section-${offset/700}`);
      }
      for (const project of data.projects) {
        await ready(`/projects/${project.slug}`);
        await page.getByRole('heading',{ name: project.title,exact: true }).waitFor();
        assert.ok((await page.title()).startsWith(`${project.title} · `));
        assert.equal(await page.locator('link[rel="canonical"]').getAttribute('href'),`${origin}/projects/${project.slug}`);
        await shot(page,shots,`${mode}-${width}-project-${project.slug}`);
        await page.getByRole('link',{ name: '← Selected work',exact: true }).click();
        await page.waitForURL(url => url.pathname === '/' && url.hash === '#work');
      }
      assert.equal((await ready('/projects/review-missing-project')).status(),404);
      await page.getByRole('heading',{ name: 'This page could not be found.',exact: true }).waitFor();
      await shot(page,shots,`${mode}-${width}-missing-project`);
      assert.equal((await ready('/review-missing-page')).status(),404);
      await page.getByRole('link',{ name: 'Back to portfolio',exact: true }).waitFor();
      await shot(page,shots,`${mode}-${width}-not-found`);
      await ready('/admin');await page.getByRole('button',{ name: 'Sign in',exact: true }).waitFor();
      await shot(page,shots,`${mode}-${width}-login`);
      console.log(`PASS: public pages, every seeded project, errors, navigation, login and persisted ${mode} theme at ${width}px`);
    }
  }
  await ready('/');await theme(page,'dark');
  await page.setViewportSize({ width: 1440,height: 1000 });
}

async function navigateAdmin(page, label, width) {
  if (width <= 950) await page.getByRole('button',{ name: 'Open navigation menu',exact: true }).click();
  await page.getByRole('button',{ name: label,exact: true }).first().click();
  await page.waitForTimeout(350);
}

export async function reviewAdmin({ page,ready,shots }) {
  const categories = ['Profile','Projects','Services','Blog writing','Experience','Skills','Achievements','Community','Social links','Site settings'];
  for (const width of [390,768,1440]) {
    await page.setViewportSize({ width,height: 900 });
    for (const mode of ['dark','light']) {
      await ready('/admin');await page.getByRole('button',{ name: 'Edit your profile' }).waitFor();
      await theme(page,mode);await shot(page,shots,`${mode}-${width}-admin-overview`);
      for (const label of [...categories,'Media library','Account']) {
        await navigateAdmin(page,label,width);
        const key = label.toLowerCase().replaceAll(' ','-');
        await shot(page,shots,`${mode}-${width}-admin-${key}`);
        if (!categories.includes(label)) continue;
        const editor = page.getByRole('button',{ name: 'Edit draft',exact: true }).first();
        if (await editor.count()) await editor.click();
        else await page.getByRole('button',{ name: 'Add new',exact: true }).click();
        await page.getByRole('button',{ name: 'Save draft',exact: true }).waitFor();
        await shot(page,shots,`${mode}-${width}-editor-${key}`);
        if (label === 'Projects') {
          await page.getByRole('button',{ name: 'Choose or upload',exact: true }).first().click();
          await page.getByRole('button',{ name: 'Upload file',exact: true }).waitFor();
          await shot(page,shots,`${mode}-${width}-media-picker`);
          await page.getByRole('button',{ name: 'Close',exact: true }).click();
        }
        await page.mouse.move(width/2,500);await page.mouse.wheel(0,15000);await page.waitForTimeout(250);
        await shot(page,shots,`${mode}-${width}-editor-bottom-${key}`);
        if (label === 'Projects') {
          await page.getByRole('button',{ name: 'Project stage',exact: false }).click();
          await shot(page,shots,`${mode}-${width}-project-stage-options`);
          await page.getByRole('menuitem',{ name: 'Concept',exact: true }).click();
        }
        await page.getByRole('button',{ name: 'Close editor',exact: true }).click();
        if (label === 'Projects') {
          await page.getByRole('button',{ name: 'History',exact: true }).first().click();
          await page.getByRole('button',{ name: 'Close',exact: true }).waitFor();
          await shot(page,shots,`${mode}-${width}-revision-history`);
          await page.getByRole('button',{ name: 'Close',exact: true }).click();
          for (const [action,key] of [['Publish','publish'],['Delete content','delete']]) {
            await page.getByRole('button',{ name: action,exact: true }).first().click();
            await page.getByRole('button',{ name: 'Cancel',exact: true }).waitFor();
            await shot(page,shots,`${mode}-${width}-confirm-${key}`);
            await page.getByRole('button',{ name: 'Cancel',exact: true }).click();
          }
        }
      }
      await ready('/admin/preview');
      await page.getByRole('button',{ name: 'Back to studio' }).waitFor();
      await shot(page,shots,`${mode}-${width}-private-preview`);
      await page.getByRole('button',{ name: 'View work',exact: true }).click();await page.waitForTimeout(650);
      await page.getByRole('button',{ name: 'Explore project' }).first().click();
      await page.waitForURL('**/admin/preview/projects/**');
      await page.getByText('Private draft preview',{ exact: true }).waitFor();
      await shot(page,shots,`${mode}-${width}-private-project`);
      console.log(`PASS: all admin categories/editors, media, account and private previews in ${mode} at ${width}px`);
    }
  }
  await ready('/admin');await page.getByRole('button',{ name: 'Edit your profile' }).waitFor();
  await theme(page,'dark');await page.setViewportSize({ width: 1440,height: 1000 });
}
