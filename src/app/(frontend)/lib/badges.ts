/**
 * Shared badge label and color logic for resource type display.
 *
 * Color encodes the collection (green=document, blue=publication, amber=dataset).
 * Text encodes the specific subtype for scannability.
 */

const STORY_TYPE_LABELS: Record<string, string> = {
  oral_history: 'Oral History',
  interview: 'Interview',
  press_release: 'Press Release',
  memoir: 'Memoir',
  field_notes: 'Field Notes',
  blog_post: 'Blog Post',
  event_summary: 'Event',
  news_article: 'News',
  other: 'Story',
  // RMBL's own posts from rmbl.org/stories (scripts/lib/rmbl-stories.ts)
  rmbl_directors_letter: "Director's Letter",
  rmbl_science_story: 'Science Story',
  rmbl_voices: 'Voices of RMBL',
  rmbl_staff_spotlight: 'Staff Spotlight',
  rmbl_field_notes: 'RMBL Field Notes',
  rmbl_education_story: 'Education Story',
  rmbl_news: 'RMBL News',
}

const PUB_TYPE_LABELS: Record<string, string> = {
  article: 'Article',
  thesis: 'Thesis',
  book: 'Book',
  chapter: 'Chapter',
  student_paper: 'Student Paper',
  other: 'Publication',
}

const DATASET_TYPE_LABELS: Record<string, string> = {
  dataset: 'Dataset',
  software: 'Software',
  collection: 'Collection',
  service: 'Service',
  other: 'Dataset',
}

export function getBadgeLabel(
  collection: 'document' | 'publication' | 'dataset' | 'story',
  subtype?: string | null,
): string {
  switch (collection) {
    case 'publication':
      return PUB_TYPE_LABELS[subtype || ''] || 'Publication'
    case 'dataset':
      return DATASET_TYPE_LABELS[subtype || ''] || 'Dataset'
    case 'document':
      return 'Document'
    case 'story':
      return STORY_TYPE_LABELS[subtype || ''] || 'Story'
  }
}

/**
 * CSS class for badge color. The collection determines the color:
 *   document  → green (badge-document)
 *   publication → blue (badge-publication)
 *   dataset → amber (badge-dataset)
 */
export function getBadgeClass(collection: 'document' | 'publication' | 'dataset' | 'story'): string {
  return `badge badge-${collection}`
}
