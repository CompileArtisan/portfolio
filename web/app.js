// ---- Sanity fetch helpers -------------------------------------------------

function sanityQueryUrl(groq) {
  const { projectId, dataset, apiVersion, useCdn } = window.SANITY_CONFIG;
  const host = useCdn ? 'apicdn.sanity.io' : 'api.sanity.io';
  return `https://${projectId}.${host}/v${apiVersion}/data/query/${dataset}?query=${encodeURIComponent(groq)}`;
}

async function sanityFetch(groq) {
  const { projectId } = window.SANITY_CONFIG;
  if (!projectId) throw new Error('No Sanity project configured — set projectId in config.js');
  const res = await fetch(sanityQueryUrl(groq));
  if (!res.ok) throw new Error('Sanity query failed: ' + res.status);
  const json = await res.json();
  return json.result;
}

function blocksToText(blocks) {
  if (!blocks) return '';
  if (typeof blocks === 'string') return blocks;
  return blocks
    .map((b) => (b.children ? b.children.map((c) => c.text).join('') : ''))
    .join('\n\n');
}

// Like blocksToText, but keeps the links an editor added to the text in the
// Studio. Returns one HTML string per paragraph.
function blocksToHtml(blocks) {
  if (!Array.isArray(blocks)) return blocks ? [blocks] : [];
  return blocks.map((b) =>
    (b.children || [])
      .map((c) => {
        const mark = (b.markDefs || []).find((d) => d._type === 'link' && (c.marks || []).includes(d._key));
        return (mark && link(mark.href, c.text)) || c.text;
      })
      .join('')
  );
}

// ---- GROQ projections -------------------------------------------------
//
// `file` and `image` schema fields store an asset *reference*, not a
// usable URL. Fetching the document plain (`*[_type == "x"]`) gets you
// back `{ asset: { _ref: "file-abc123-pdf" } }` — not a link, and not an
// <img> src. `asset->url` (or `asset->{url, mimeType}`) dereferences the
// reference to the real, fetchable URL. Every query below that touches a
// file/image field does this explicitly; without it the field is
// effectively invisible on the page no matter what's uploaded in Studio.
//
// Fields whose schema type is `link` (an object with an `url` string OR
// an uploaded `file`) resolve the same way, via a small helper:
// `coalesce(x.file.asset->url, x.url)` — if an editor uploaded a file,
// that wins; otherwise fall back to the external URL they typed in.

function linkField(fieldName, alias) {
  return `"${alias || fieldName}": coalesce(${fieldName}.file.asset->url, ${fieldName}.url)`;
}

const EXPERIENCE_QUERY = `*[_type == "experience"] | order(order asc){
  organization,
  ${linkField('organizationUrl')},
  category,
  dateRange,
  lab,
  advisorName,
  ${linkField('advisorUrl')},
  bullets,
  order,
  "logo": logo.asset->url,
  "logoIsOpaque": logo.asset->metadata.isOpaque,
  "logoColor": logo.asset->metadata.palette.dominant.background,
  documents[]{
    label,
    "url": file.asset->url
  }
}`;

const EDUCATION_QUERY = `*[_type == "education"] | order(order asc){
  institution,
  ${linkField('institutionUrl')},
  qualification,
  dateRange,
  scoreLabel,
  bullets,
  order
}`;

const SKILL_QUERY = `*[_type == "skill"] | order(order asc){
  category,
  items,
  order
}`;

const PROJECT_QUERY = `*[_type == "project"] | order(order asc){
  title,
  description,
  tags,
  ${linkField('linkGithub')},
  ${linkField('linkExtra')},
  linkExtraLabel,
  mediaAlt,
  order,
  "mediaUrl": media.asset->url,
  "mediaMimeType": media.asset->mimeType
}`;

const OPEN_SOURCE_QUERY = `*[_type == "openSourceContribution"] | order(mergedAt desc){
  repo,
  prLabel,
  organization,
  mergedAt,
  ${linkField('url')}
}`;

const PUBLICATION_QUERY = `*[_type == "publication"] | order(_createdAt desc){
  title,
  venue,
  dateLabel,
  presentationType,
  authors,
  ${linkField('paperUrl')},
  ${linkField('codeUrl')}
}`;

const TALK_QUERY = `*[_type == "talk"] | order(order asc){
  title,
  venue,
  dateLabel,
  talkType,
  description,
  ${linkField('link')},
  order
}`;

const PATENT_QUERY = `*[_type == "patent"] | order(order asc){
  title,
  status,
  patentNumber,
  dateLabel,
  inventors,
  ${linkField('link')},
  order
}`;

const CERTIFICATION_QUERY = `*[_type == "certification"] | order(order asc){
  title,
  issuer,
  dateLabel,
  ${linkField('credentialUrl')},
  order,
  "fileUrl": file.asset->url
}`;

const ACHIEVEMENT_QUERY = `*[_type == "achievement"] | order(order asc){
  title,
  issuer,
  dateLabel,
  tier,
  description,
  order,
  documents[]{
    label,
    "url": file.asset->url
  }
}`;

const SITE_SETTINGS_QUERY = `*[_type == "siteSettings"][0]{
  ...,
  "profileImageUrl": profileImage.asset->url,
  "lastUpdated": *[defined(_updatedAt)] | order(_updatedAt desc)[0]._updatedAt,
  "links": links[]{
    label,
    ${linkField('url')}
  }
}`;

// ---- Data loading -----------------------------------------------------
//
// No seed/demo fallback. Every field defaults to something empty and safe
// (null, '', or []) if Sanity has no data yet or the query fails — the
// render functions below all know how to show a graceful empty state
// instead of crashing.

async function loadData() {
  const [
    settings,
    experience,
    education,
    skills,
    projects,
    openSource,
    blogs,
    publications,
    preprints,
    talks,
    patents,
    certifications,
    achievements,
  ] = await Promise.all([
    sanityFetch(SITE_SETTINGS_QUERY).catch(() => null),
    sanityFetch(EXPERIENCE_QUERY).catch(() => []),
    sanityFetch(EDUCATION_QUERY).catch(() => []),
    sanityFetch(SKILL_QUERY).catch(() => []),
    sanityFetch(PROJECT_QUERY).catch(() => []),
    sanityFetch(OPEN_SOURCE_QUERY).catch(() => []),
    sanityFetch('*[_type == "blogPost"] | order(_createdAt desc)').catch(() => []),
    sanityFetch(PUBLICATION_QUERY).catch(() => []),
    sanityFetch('*[_type == "preprint"] | order(_createdAt desc)').catch(() => []),
    sanityFetch(TALK_QUERY).catch(() => []),
    sanityFetch(PATENT_QUERY).catch(() => []),
    sanityFetch(CERTIFICATION_QUERY).catch(() => []),
    sanityFetch(ACHIEVEMENT_QUERY).catch(() => []),
  ]);

  return {
    settings: settings
      ? {
          name: settings.name || '',
          profileImageUrl: settings.profileImageUrl || '',
          eyebrow: settings.eyebrow || '',
          bioText: blocksToText(settings.bio),
          bioParagraphs: blocksToHtml(settings.bio),
          status: settings.status || '',
          funFact: settings.funFact || '',
          email: settings.email || '',
          links: settings.links || [],
          lastUpdated: settings.lastUpdated || '',
          sectionVisibility: settings.sectionVisibility || {},
        }
      : null,
    experience: (experience || []).map(normalizeExperience),
    education: education || [],
    skills: skills || [],
    projects: (projects || []).map(normalizeProject),
    openSource: openSource || [],
    blogs: (blogs || []).map((b) => ({ ...b, url: b.slug ? `/blog/${b.slug.current}` : b.url || '#' })),
    publications: publications || [],
    preprints: preprints || [],
    talks: (talks || []).map(normalizeTalk),
    patents: patents || [],
    certifications: certifications || [],
    achievements: (achievements || []).map(normalizeAchievement),
    githubHandle: (settings && settings.githubHandle) || '',
  };
}

function normalizeExperience(e) {
  return { ...e, bullets: (e.bullets || []).map((b) => (typeof b === 'string' ? b : blocksToText([b]))) };
}
function normalizeProject(p) {
  return { ...p, description: typeof p.description === 'string' ? p.description : blocksToText(p.description) };
}
function normalizeAchievement(a) {
  return { ...a, descriptionText: blocksToText(a.description) };
}
function normalizeTalk(t) {
  return { ...t, descriptionText: blocksToText(t.description) };
}

// ---- Rendering ----------------------------------------------------------

function el(html) {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild;
}

function emptyState(text) {
  return `<p>${text}</p>`;
}

function link(url, label) {
  return url ? `<a href="${url}" target="_blank" rel="noopener">${label}</a>` : '';
}

// Joins the non-empty parts, so missing fields never leave stray separators.
function join(parts, separator) {
  return parts.filter(Boolean).join(separator);
}

function section(id, title, body) {
  return `
  <section id="${id}">
    <h2>${title}</h2>
    ${body}
  </section>`;
}

// The one layout every list on the page shares: a bold title with its
// details stacked underneath, one per line. `after` is for block content
// (a nested list, media) that can't sit inside the paragraph.
function entry(title, lines, after = '') {
  return `<li><p>${join([`<b>${title || ''}</b>`, ...lines], '<br />')}</p>${after}</li>`;
}

function list(items, renderItem) {
  return `<ul>${items.map(renderItem).join('')}</ul>`;
}

function bulletList(bullets) {
  return bullets.length ? `<ul>${bullets.map((b) => `<li>${b}</li>`).join('')}</ul>` : '';
}

function documentLinks(documents) {
  return (documents || []).map((d) => link(d.url, d.label || 'document'));
}

function withNote(title, note) {
  return `${title || ''}${note ? ` (${note})` : ''}`;
}

// Every section this site can show, in display order. `key` matches a
// boolean field on siteSettings.sectionVisibility (Studio: "Section
// Visibility"); a section renders only when that field isn't `false`
// (so old Site Settings docs without the field yet still show everything).
const SECTIONS = [
  'about',
  'experience',
  'education',
  'skills',
  'projects',
  'openSource',
  'github',
  'blogs',
  'publications',
  'preprints',
  'talks',
  'patents',
  'certifications',
  'achievements',
  'guestbook',
];

function isSectionVisible(visibility, key) {
  return !visibility || visibility[key] !== false;
}

function renderHero(s) {
  if (!s) {
    return `
    <section id="about">
      <h1>Add your details in the Studio</h1>
      <p>No "Site Settings" document exists in Sanity yet — create one in the Studio (it's a singleton, so create exactly one) to fill in your name, bio, links and email.</p>
    </section>`;
  }
  const contact = join(
    [
      s.email ? `Email: ${s.email.replace(/@/g, '[at]').replace(/\./g, '[dot]')}` : '',
      ...(s.links || []).map((l) => link(l.url, l.label)),
    ],
    '<br />'
  );
  const about = [...s.bioParagraphs, s.status, s.funFact]
    .filter(Boolean)
    .map((text) => `<p>${text}</p>`)
    .join('');
  return `
  <section id="about">
    <h1>${s.name || 'Your name'}</h1>
    ${s.profileImageUrl ? `<img src="${s.profileImageUrl}?w=320&h=320&fit=crop" alt="${s.name || 'Profile picture'}" width="160" height="160" />` : ''}
    ${s.eyebrow ? `<p>${s.eyebrow}</p>` : ''}
    ${contact ? `<h2>Contact</h2><p>${contact}</p>` : ''}
    ${about ? `<h2>About</h2>${about}` : ''}
  </section>`;
}

// A light logo on a transparent background would vanish on the white page,
// so Sanity's image CDN is asked to fill the background with black.
function needsDarkBackground(isOpaque, hexColor) {
  if (isOpaque !== false || !hexColor) return false;
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hexColor.slice(i, i + 2), 16));
  return (r + g + b) / 3 > 160;
}

function renderExperienceItem(e) {
  const advisor = e.advisorName ? `Advisor: ${link(e.advisorUrl, e.advisorName) || e.advisorName}` : '';
  // alt is empty because the organization's name is right next to the logo.
  const background = needsDarkBackground(e.logoIsOpaque, e.logoColor) ? '&bg=000' : '';
  const logo = e.logo ? `<img src="${e.logo}?h=72${background}" alt="" height="24" />` : '';
  return entry(
    join([logo, e.organization], ' '),
    [e.dateRange, join([e.lab, advisor], ' | '), join([link(e.organizationUrl, 'link'), ...documentLinks(e.documents)], ' | ')],
    bulletList(e.bullets || [])
  );
}

// Research/work experience and club/organizing roles render as two visibly
// separate groups (each with its own sub-heading), driven by the
// `category` field on the experience document ('research' | 'leadership').
// Anything with no category set (older documents) falls into "research" so
// nothing silently disappears.
function renderExperience(items) {
  if (!items.length) {
    return section('experience', 'Experience', emptyState('Nothing here yet — add "Experience" documents in the Studio.'));
  }
  const research = items.filter((e) => e.category !== 'leadership');
  const leadership = items.filter((e) => e.category === 'leadership');
  return join(
    [
      research.length ? section('experience', 'Experience', list(research, renderExperienceItem)) : '',
      leadership.length
        ? section(research.length ? 'leadership' : 'experience', 'Leadership', list(leadership, renderExperienceItem))
        : '',
    ],
    '\n'
  );
}

function renderEducation(items) {
  if (!items.length) {
    return section('education', 'Education', emptyState('Nothing here yet — add "Education" documents in the Studio.'));
  }
  return section(
    'education',
    'Education',
    list(items, (ed) =>
      entry(
        ed.institution,
        [join([ed.qualification, ed.scoreLabel], ' | '), ed.dateRange, link(ed.institutionUrl, 'link')],
        bulletList((ed.bullets || []).map((b) => (typeof b === 'string' ? b : blocksToText([b]))))
      )
    )
  );
}

function renderSkills(items) {
  if (!items.length) {
    return section('skills', 'Skills', emptyState('Nothing here yet — add "Skill Category" documents in the Studio.'));
  }
  return section(
    'skills',
    'Skills',
    list(items, (s) => `<li><b>${s.category || ''}</b>: ${(s.items || []).join(', ')}</li>`)
  );
}

function renderProjects(items) {
  if (!items.length) {
    return section('projects', 'Projects', emptyState('Nothing here yet — add "Project" documents in the Studio.'));
  }
  return section(
    'projects',
    'Projects',
    list(items, (p) => {
      const isVideo = (p.mediaMimeType || '').startsWith('video/');
      const media = !p.mediaUrl
        ? ''
        : isVideo
          ? `<video src="${p.mediaUrl}" controls playsinline></video>`
          : `<img src="${p.mediaUrl}" alt="${p.mediaAlt || p.title || ''}" />`;
      return entry(
        p.title,
        [
          p.description,
          (p.tags || []).length ? `<i>${p.tags.join(', ')}</i>` : '',
          join([link(p.linkGithub, 'code'), link(p.linkExtra, p.linkExtraLabel || 'link')], ' | '),
        ],
        media
      );
    })
  );
}

function renderOpenSource(items) {
  if (!items.length) {
    return section('opensource', 'Open Source', emptyState('Nothing here yet — add "Open Source Contribution" documents in the Studio.'));
  }
  return section(
    'opensource',
    'Open Source',
    list(items, (o) => `<li>${withNote(join([link(o.url, o.repo) || o.repo, o.prLabel], ': '), o.organization)}</li>`)
  );
}

function renderGithub(handle) {
  if (!handle) {
    return section('github', 'GitHub', emptyState('Add a GitHub username in Site Settings to show your contribution graph here.'));
  }
  return section(
    'github',
    'GitHub',
    link(
      `https://github.com/${handle}`,
      `<img src="https://ghchart.rshah.org/${handle}" alt="${handle}'s GitHub contribution graph" />`
    )
  );
}

function renderBlogs(items) {
  if (!items.length) {
    return section('blogs', 'Blogs', emptyState('Nothing here yet — add "Blog Post" documents in the Studio.'));
  }
  return section('blogs', 'Blogs', list(items, (b) => entry(link(b.url, b.title), [b.dateLabel, b.summary])));
}

// Your own name is underlined, since titles and venues are already bold.
function authorsLine(authors) {
  return (authors || [])
    .map((a) => (a.isSelf ? `<u>${a.name}</u>` : a.name))
    .join(', ');
}

function boldLine(text) {
  return text ? `<b>${text}</b>` : '';
}

function renderPublications(items) {
  if (!items.length) {
    return section('publications', 'Papers', emptyState('Nothing here yet — add "Publication" documents in the Studio.'));
  }
  return section(
    'publications',
    'Papers',
    list(items, (p) =>
      entry(withNote(p.title, p.presentationType), [
        authorsLine(p.authors),
        boldLine(join([p.venue, p.dateLabel], ', ')),
        join([link(p.paperUrl, 'paper'), link(p.codeUrl, 'code')], ' | '),
      ])
    )
  );
}

function renderPreprints(items) {
  if (!items.length) {
    return section('preprints', 'Preprints', emptyState('Nothing here yet — add "Preprint" documents in the Studio.'));
  }
  return section(
    'preprints',
    'Preprints',
    list(items, (p) =>
      entry(withNote(p.title, p.status), [
        authorsLine(p.authors),
        p.arxivId ? link(`https://arxiv.org/abs/${p.arxivId}`, `arXiv:${p.arxivId}`) : '',
      ])
    )
  );
}

function renderTalks(items) {
  if (!items.length) {
    return section('talks', 'Talks', emptyState('Nothing here yet — add "Talk / Presentation" documents in the Studio.'));
  }
  return section(
    'talks',
    'Talks',
    list(items, (t) =>
      entry(withNote(t.title, t.talkType), [
        boldLine(join([t.venue, t.dateLabel], ', ')),
        t.descriptionText,
        link(t.link, 'slides / recording'),
      ])
    )
  );
}

function renderPatents(items) {
  if (!items.length) {
    return section('patents', 'Patents', emptyState('Nothing here yet — add "Patent" documents in the Studio.'));
  }
  return section(
    'patents',
    'Patents',
    list(items, (p) =>
      entry(withNote(p.title, p.status), [
        authorsLine(p.inventors),
        join([p.patentNumber, p.dateLabel], ', '),
        link(p.link, 'patent'),
      ])
    )
  );
}

function renderCertifications(items) {
  if (!items.length) {
    return section('certifications', 'Certifications', emptyState('Nothing here yet — add "Certification" documents in the Studio.'));
  }
  // One line each: the title itself links to the credential.
  return section(
    'certifications',
    'Certifications',
    list(items, (c) => {
      const url = c.credentialUrl || c.fileUrl;
      const certificate = c.credentialUrl ? link(c.fileUrl, 'certificate') : '';
      const details = join([join([c.issuer, c.dateLabel], ', '), certificate], ' | ');
      return `<li>${join([link(url, c.title) || c.title, details], ': ')}</li>`;
    })
  );
}

function renderAchievements(items) {
  if (!items.length) {
    return section('achievements', 'Achievements', emptyState('Nothing here yet — add "Achievement / Award" documents in the Studio.'));
  }
  return section(
    'achievements',
    'Achievements',
    list(items, (a) =>
      entry(join([a.title, a.tier], ', '), [
        join([a.issuer, a.dateLabel], ', '),
        a.descriptionText,
        join(documentLinks(a.documents), ' | '),
      ])
    )
  );
}

function renderGuestbook() {
  return section(
    'guestbook',
    'Guestbook',
    '<p>Sign in to leave a note. (Wire this up to your own auth + a Sanity "guestbookEntry" document type to make it live.)</p>'
  );
}

// `lastUpdated` is the time of the newest published edit in Sanity.
function renderFooter(lastUpdated) {
  const date = lastUpdated ? new Date(lastUpdated) : null;
  const label = date ? `${String(date.getMonth() + 1).padStart(2, '0')}/${date.getFullYear()}` : '';
  return `
  <hr />
  <footer>${label ? `Last updated: ${label}` : ''}</footer>`;
}

function renderError(message) {
  return `
  <p>
    Couldn't load your content: ${message}.
    <br/>Check that your Sanity dataset is public, the CORS origin for this page is whitelisted, and config.js has the right projectId/dataset.
  </p>`;
}

// ---- Meta (title / description) -----------------------------------------
//
// index.html ships a generic placeholder title/description as a pre-JS
// fallback. Once Site Settings loads, this overwrites both from real
// data — no more hardcoded name baked into the HTML.

function setSiteMeta(s) {
  if (!s) return;
  document.title = s.name ? `${s.name}${s.eyebrow ? ' — ' + s.eyebrow : ''}` : document.title;
  const descText = s.bioText || s.status || '';
  if (descText) {
    let meta = document.querySelector('meta[name="description"]');
    if (!meta) {
      meta = document.createElement('meta');
      meta.setAttribute('name', 'description');
      document.head.appendChild(meta);
    }
    meta.setAttribute('content', descText);
  }
}

// ---- Boot -----------------------------------------------------------------

// Maps each SECTIONS key to the render call that produces its markup.
// Kept separate from SECTIONS itself so the display order and the
// render functions can't drift apart.
function renderersFor(data) {
  return {
    about: () => renderHero(data.settings),
    experience: () => renderExperience(data.experience),
    education: () => renderEducation(data.education),
    skills: () => renderSkills(data.skills),
    projects: () => renderProjects(data.projects),
    openSource: () => renderOpenSource(data.openSource),
    github: () => renderGithub(data.githubHandle),
    blogs: () => renderBlogs(data.blogs),
    publications: () => renderPublications(data.publications),
    preprints: () => renderPreprints(data.preprints),
    talks: () => renderTalks(data.talks),
    patents: () => renderPatents(data.patents),
    certifications: () => renderCertifications(data.certifications),
    achievements: () => renderAchievements(data.achievements),
    guestbook: () => renderGuestbook(),
  };
}

async function main() {
    const app = document.getElementById('app');
    try {
        const data = await loadData();
        setSiteMeta(data.settings);
        const visibility = (data.settings && data.settings.sectionVisibility) || {};
        const renderers = renderersFor(data);
        const body = SECTIONS.filter((key) => isSectionVisible(visibility, key))
            .map((key) => renderers[key]())
            .join('\n');
        app.innerHTML = [
            '<main>',
            body,
            renderFooter(data.settings && data.settings.lastUpdated),
            '</main>',
        ].join('\n');
    } catch (e) {
        app.innerHTML = renderError(e.message);
    }
}

main();
