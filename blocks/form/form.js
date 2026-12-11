import createField from './form-fields.js';
import { readBlockConfig, trackForm } from '../../scripts/aep-form.js';
import { runPostSubmit } from '../../scripts/form-post-submit.js';

async function createForm(formHref, submitHref) {
  const { pathname } = new URL(formHref);
  const resp = await fetch(pathname);
  const json = await resp.json();

  const form = document.createElement('form');
  if (submitHref) form.dataset.action = submitHref;

  const fields = await Promise.all(json.data.map((fd) => createField(fd, form)));
  fields.forEach((field) => {
    if (field) {
      form.append(field);
    }
  });

  // group fields into fieldsets
  const fieldsets = form.querySelectorAll('fieldset');
  fieldsets.forEach((fieldset) => {
    form.querySelectorAll(`[data-fieldset="${fieldset.name}"`).forEach((field) => {
      fieldset.append(field);
    });
  });

  return form;
}

function generatePayload(form) {
  const payload = {};

  [...form.elements].forEach((field) => {
    if (field.name && field.type !== 'submit' && !field.disabled) {
      if (field.type === 'radio') {
        if (field.checked) payload[field.name] = field.value;
      } else if (field.type === 'checkbox') {
        if (field.checked) payload[field.name] = payload[field.name] ? `${payload[field.name]},${field.value}` : field.value;
      } else {
        payload[field.name] = field.value;
      }
    }
  });
  return payload;
}

function showSuccessPopup(message) {
  const overlay = document.createElement('div');
  overlay.className = 'form-success-overlay';
  overlay.setAttribute('aria-live', 'polite');
  const popup = document.createElement('div');
  popup.className = 'form-success-popup';
  const icon = document.createElement('span');
  icon.className = 'form-success-icon';
  icon.setAttribute('aria-hidden', 'true');
  const text = document.createElement('p');
  text.className = 'form-success-text';
  text.textContent = message;
  popup.append(icon, text);
  overlay.append(popup);
  document.body.append(overlay);
  requestAnimationFrame(() => overlay.classList.add('visible'));
  setTimeout(() => {
    overlay.classList.remove('visible');
    setTimeout(() => overlay.remove(), 300);
  }, 3500);
}

async function handleSubmit(form, config = {}) {
  if (form.getAttribute('data-submitting') === 'true') return;

  const submit = form.querySelector('button[type="submit"]');
  try {
    form.setAttribute('data-submitting', 'true');
    submit.disabled = true;

    // create payload
    const payload = generatePayload(form);
    // without a submit link there is nothing to post, the form only reports to AEP
    const response = form.dataset.action
      ? await fetch(form.dataset.action, {
        method: 'POST',
        body: JSON.stringify({ data: payload }),
        headers: {
          'Content-Type': 'application/json',
        },
      })
      : { ok: true };
    if (response.ok) {
      // after a successful submit: save the visitor, webhook, data sheet, message, redirect (scripts/form-post-submit.js).
      // a confirmation page set in the form sheet still counts as the redirect
      const settings = { ...config, redirect: config.redirect || form.dataset.confirmation || '' };
      const { message } = await runPostSubmit({ config: settings, values: payload });
      if (message) showSuccessPopup(message);
    } else {
      const error = await response.text();
      throw new Error(error);
    }
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error(e);
  } finally {
    form.setAttribute('data-submitting', 'false');
    submit.disabled = false;
  }
}

export default async function decorate(block) {
  const links = [...block.querySelectorAll('a')].map((a) => a.href);
  // the form sheet is a .json link on this site (authored with the aem.page url, so match aem hosts too)
  const isSiteLink = (link) => link.startsWith(window.location.origin)
    || /^https:\/\/[a-z0-9-]+--[a-z0-9-]+--[a-z0-9-]+\.aem\.(page|live)\//.test(link);
  const formLink = links.find((link) => isSiteLink(link) && link.endsWith('.json'));
  const submitLink = links.find((link) => link !== formLink);
  if (!formLink) return;

  const config = readBlockConfig(block);
  const form = await createForm(formLink, submitLink);
  // the authored rows (form sheet link, settings) stay in the page, hidden, so Universal Editor can still
  // select them. The settings were read above.
  [...block.children].forEach((row) => { row.hidden = true; });
  block.prepend(form);
  if (config['alt-link']) {
    // optional "or" divider and a second link below the form (for example Create an account)
    const alt = document.createElement('div');
    alt.className = 'form-alt';
    alt.innerHTML = '<div class="form-alt-divider"><span>or</span></div>';
    const link = document.createElement('a');
    link.className = 'form-alt-link';
    link.href = config['alt-link'];
    link.textContent = config['alt-link-text'] || 'Continue';
    alt.append(link);
    block.append(alt);
  }
  const tracking = trackForm(form, config, generatePayload);

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const valid = form.checkValidity();
    if (valid) {
      tracking.submit();
      handleSubmit(form, config);
    } else {
      const firstInvalidEl = form.querySelector(':invalid:not(fieldset)');
      if (firstInvalidEl) {
        firstInvalidEl.focus();
        firstInvalidEl.scrollIntoView({ behavior: 'smooth' });
      }
    }
  });
}
