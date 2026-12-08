import type { Furniture, FurnitureCategory } from '@nox/formats';

/** Guesses a catalog category (and placement) from a model's file name. */
export function guessCategory(name: string): { category: FurnitureCategory; placement: Furniture['placement'] } {
  const words: [RegExp, FurnitureCategory, Furniture['placement']?][] = [
    [/sofa|couch|chair|armchair|stool|bench|seat/, 'seating'],
    [/table|desk|counter|nightstand/, 'surfaces'],
    [/bed|crib|bunk/, 'beds'],
    [/ceiling|chandelier|pendant/, 'lighting', 'ceiling'],
    [/lamp|light|sconce/, 'lighting'],
    [/fridge|stove|oven|sink|cooker|kitchen|dishwasher/, 'kitchen'],
    [/toilet|bath|shower|basin|tub/, 'bathroom'],
    [/tv|television|computer|monitor|speaker|radio|console/, 'electronics'],
    [/shelf|shelves|wardrobe|cabinet|dresser|drawer|bookcase|closet/, 'storage'],
    [/plant|tree|flower|cactus|bush|pot/, 'plants'],
    [/painting|picture|frame|mirror|clock|poster/, 'decor', 'wall'],
    [/rug|carpet|vase|statue|decor|curtain/, 'decor'],
    [/grill|barbecue|fence|swing|parasol|outdoor/, 'outdoor'],
  ];
  const lower = name.toLowerCase();
  for (const [pattern, category, placement] of words) if (pattern.test(lower)) return { category, placement: placement ?? 'floor' };
  return { category: 'misc', placement: 'floor' };
}
