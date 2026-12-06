import { parseConfig } from '../src/config/env.js';
import { createPool } from '../src/db/pool.js';
import { ContentService } from '../src/services/content.js';
const pool = createPool(parseConfig(process.env)); const content = new ContentService(pool);
try {
  const [[admin]] = await pool.query('SELECT id FROM administrators ORDER BY id LIMIT 1');
  if (!admin) throw new Error('Create your administrator first.');
  const records = [
    ['profile',{ slug: 'profile',full_name: 'Nazim Ul Hasan',headline: 'Technology. Growth. Community.',introduction: 'Working at the intersection of application development, digital marketing, business development, and product thinking.',biography: 'I bring a practical, people-focused approach to technology and growth. My journey with bdapps began as a Developer in 2020, followed by Campus Ambassador roles in 2022 and 2023, and later mentoring. My work also includes brand promotion, social media, and business development at Texion.tech.',seo_title: 'Nazim Ul Hasan — Technology, Growth & Community',seo_description: 'Explore the work, ideas, and community involvement of Nazim Ul Hasan.' }],
    ['settings',{ slug: 'settings',site_title: 'Nazim Ul Hasan',footer_note: 'Built with curiosity. Shaped by community.' }],
    ['services',{ slug: 'app-development',title: 'App development',summary: 'Application planning and development, with a focus on useful features, clear interfaces, and a practical path from idea to product.',display_order: 0 }],
    ['services',{ slug: 'digital-marketing-growth',title: 'Digital marketing & growth',summary: 'Support for digital visibility through SEO, social media, and marketing work that connects brands with the people they serve.',display_order: 1 }],
    ['services',{ slug: 'business-development',title: 'Business development',summary: 'Brand promotion and business development support to turn opportunities into clear priorities, useful relationships, and practical next steps.',display_order: 2 }],
    ...[
      ['homedoc-emergency','HomeDoc Emergency','An emergency home-doctor dispatch concept.'],
      ['deskmate','DeskMate','A student workspace product concept.'],
      ['find-tutor','Find Tutor','A tutor discovery application.'],
      ['edubank-ai','EduBank AI','An AI-assisted MCQ examination preparation concept.']
    ].map(([slug,title,summary],i) => ['projects',{ slug,title,summary,description: summary,category: 'Product concept',lifecycle: 'concept',featured: i < 2,display_order: i }]),
    ['experience',{ slug: 'bdapps-developer',organization: 'bdapps',role: 'Developer',description: 'Joined bdapps as a Developer in 2020. Participated in app-development activities.' }],
    ['experience',{ slug: 'bdapps-campus-ambassador',organization: 'bdapps',role: 'Campus Ambassador',description: 'Served in 2022 and 2023. Coordinated more than 15 workshops, seminars, and community activities during this period.',display_order: 1 }],
    ['experience',{ slug: 'bdapps-mentor',organization: 'bdapps',role: 'Mentor',description: 'Later became a bdapps Mentor, supporting community learning and student engagement.',display_order: 2 }],
    ['experience',{ slug: 'texion',organization: 'Texion.tech',role: 'Brand promotion, social media & business development',description: 'Joined Texion.tech in a role involving brand promotion, social media, and business development. Dates and current status are not specified.',display_order: 3 }],
    ['achievements',{ slug: 'top-campus-ambassador-2022',title: '7th among the Top 10 Campus Ambassadors',organization: 'bdapps',description: 'Ranked 7th among bdapps Top 10 Campus Ambassadors in 2022.' }],
    ['achievements',{ slug: 'champion-campus-ambassador-2023',title: 'Champion Campus Ambassador',organization: 'bdapps',description: 'Became Champion Campus Ambassador in 2023.',display_order: 1 }],
    ['community',{ slug: 'workshops-community',title: 'Learning together, building together',organization: 'bdapps',role: 'Campus Ambassador & Mentor',description: 'Coordinated more than 15 workshops, seminars, and community activities during 2022–2023. Participated in mentoring, student engagement, community learning, and app-development activities.' }],
    ...Object.entries({ 'Software & Application Development': ['Flutter','Node.js','Application development'], 'Digital Marketing & SEO': ['Digital marketing','SEO','Lead generation','Social media marketing'], 'Business & Product': ['Business development','Product thinking','Brand growth'], 'Leadership & Community': ['Mentoring','Event coordination'] }).flatMap(([category,names]) => names.map((name,i) => ['skills',{ slug: name.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/-$/,''),name,category,display_order: i }]))
  ];
  let added = 0;
  for (const [kind,record] of records) {
    const [[exists]] = await pool.execute('SELECT id FROM content_entries WHERE kind=? AND slug=?',[kind,record.slug]);
    if (!exists) { await content.save(kind,record,admin.id); added++; }
  }
  console.log(`Added ${added} editable drafts. Review and publish from /admin. No dates, links, photos, or credentials were invented.`);
} finally { await pool.end(); }
