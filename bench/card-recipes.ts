import type { CardRecipe } from "../lib/engineer-card-ai";

/**
 * Recipes for the engineer's card prompt check (`npm run eval:cards`). Each one tests something that's easy
 * to get wrong. Add your own with CARD_RECIPES=path/to/recipes.json (see README → Engineer's card).
 */
export type EvalRecipe = CardRecipe & { why: string };

const i = (name: string, amount: string | null = null, optional = false) => ({ name, amount, optional });

export const SAMPLE_RECIPES: EvalRecipe[] = [
  {
    why: "Baking: preheat goes in 'before', dry ingredients sifted separately, wet built up in stages, chill",
    title: "Peanut Butter Cookies",
    servings: 24,
    ingredients: [
      i("Peanut butter", "1/2 cup (130 g)"), i("Unsalted butter", "1/2 cup (110 g)"), i("Granulated sugar", "1/2 cup (100 g)"),
      i("Brown sugar", "1/2 cup (110 g)"), i("Egg", "1"), i("All purpose flour", "1 1/4 cups (160 g)"),
      i("Baking soda", "1/2 tsp"), i("Salt", "1/4 tsp"),
    ],
    steps: [
      "Mix the peanut butter and butter until smooth.",
      "Mix in both sugars, then the egg.",
      "Sift the flour, baking soda and salt together.",
      "Slowly add the dry ingredients to the peanut butter mixture while stirring.",
      "Refrigerate the dough for at least 1 hour.",
      "Preheat the oven to 190°C.",
      "Form 1 inch balls, flatten with a fork and bake for 9 minutes.",
    ],
  },
  {
    why: "Stir-fry: several parts cooked separately and joined at the end, a sauce mixed first, a garnish",
    title: "Stir-Fried Noodles",
    servings: 2,
    ingredients: [
      i("Egg noodles", "200 g"), i("Firm tofu", "200 g"), i("Ginger", "1 thumb"), i("Garlic", "3 cloves"), i("Carrot", "1"),
      i("Capsicum", "1"), i("Bok choy", "2 heads"), i("Soy sauce", "3 tbsp"), i("Oyster sauce", "1 tbsp"), i("Sesame oil", "1 tsp"),
      i("Spring onion", "2", true),
    ],
    steps: [
      "Cook the noodles in boiling water for 3 minutes, then drain.",
      "Cube the tofu and pan-fry for 5 minutes until golden. Set aside.",
      "Mince the ginger and garlic. Thinly slice the carrot, capsicum and bok choy.",
      "Stir-fry the ginger and garlic for 30 seconds, add the vegetables and stir-fry for 2 minutes.",
      "Whisk the soy sauce, oyster sauce and sesame oil.",
      "Add the noodles, tofu and sauce and toss for 1 to 2 minutes.",
      "Top with sliced spring onion.",
    ],
  },
  {
    why: "A marinade, a long simmer, and rice served alongside (two parts that must end in one box)",
    title: "Chicken Curry with Rice",
    servings: 4,
    ingredients: [
      i("Chicken thighs", "600 g"), i("Yoghurt", "1/2 cup"), i("Curry powder", "2 tbsp"), i("Onion", "1"), i("Oil", "2 tbsp"),
      i("Canned tomatoes", "400 g"), i("Coconut milk", "200 ml"), i("Basmati rice", "1 1/2 cups"), i("Water", "3 cups"),
      i("Coriander", "a handful", true),
    ],
    steps: [
      "Mix the yoghurt and curry powder, coat the chicken and marinate for 30 minutes.",
      "Dice the onion and fry it in the oil for 5 minutes.",
      "Add the chicken and fry for 5 minutes.",
      "Add the tomatoes and coconut milk and simmer for 25 minutes.",
      "Meanwhile, cook the rice in the water for 12 minutes, then rest it for 5 minutes.",
      "Serve the curry over the rice with coriander.",
    ],
  },
  {
    why: "No cooking: a dressing made separately, vegetables cut different ways, everything tossed",
    title: "Greek Salad",
    servings: 4,
    ingredients: [
      i("Tomatoes", "4"), i("Cucumber", "1"), i("Red onion", "1/2"), i("Feta", "200 g"), i("Kalamata olives", "1/2 cup"),
      i("Olive oil", "3 tbsp"), i("Red wine vinegar", "1 tbsp"), i("Dried oregano", "1 tsp"),
    ],
    steps: [
      "Cut the tomatoes into wedges and slice the cucumber.",
      "Thinly slice the red onion.",
      "Whisk the olive oil, vinegar and oregano.",
      "Toss the vegetables and olives with the dressing.",
      "Crumble the feta over the top and serve.",
    ],
  },
  {
    why: "An ingredient used twice (oil, divided) and an egg cooked first then added back",
    title: "Egg Fried Rice",
    servings: 2,
    ingredients: [
      i("Vegetable oil", "2 tbsp, divided"), i("Eggs", "2"), i("Cold cooked rice", "3 cups"), i("Frozen peas", "1/2 cup"),
      i("Soy sauce", "2 tbsp"), i("Spring onions", "2"),
    ],
    steps: [
      "Heat 1 tbsp of the oil, scramble the beaten eggs until just set, then take them out.",
      "Heat the rest of the oil, add the rice and peas and stir-fry for 4 minutes.",
      "Add the soy sauce and the eggs and stir-fry for 1 minute.",
      "Stir through the sliced spring onions and serve.",
    ],
  },
  {
    why: "Wet and dry mixed separately, batter rests, cooked in batches, optional toppings",
    title: "Pancakes",
    servings: 4,
    ingredients: [
      i("Plain flour", "1 1/2 cups"), i("Baking powder", "2 tsp"), i("Sugar", "1 tbsp"), i("Milk", "1 1/4 cups"), i("Egg", "1"),
      i("Melted butter", "3 tbsp"), i("Maple syrup", null, true), i("Berries", null, true),
    ],
    steps: [
      "Whisk the flour, baking powder and sugar in a bowl.",
      "Whisk the milk, egg and melted butter in a jug.",
      "Pour the wet ingredients into the dry and stir until just combined. Rest for 5 minutes.",
      "Cook 1/4 cup of batter at a time in a hot pan for 2 minutes each side.",
      "Serve with maple syrup and berries.",
    ],
  },
];
