// The made-up names on a class leaderboard: one first word and one thing with its own emoji ("Lucky Turtle"). The app
// (averages-leaderboard-art.js) draws each thing; both lists have to stay the same. Words and emojis that work as an
// insult are left out on purpose: names are random, so nobody can pick one for someone else.
export const FIRST: readonly string[] = `Turbo Sneaky Cosmic Jazzy Polite Tiny Mellow Speedy Twisty Zippy Lucky Fancy Chill Wobbly Royal Swift Quiet Brave Sleepy Bouncy Electric Mighty Dizzy Fuzzy Sparkly Funky Groovy Curious Clever Cheerful Daring Epic Frosty Golden Happy Jolly Magnetic Nifty Peppy Pixel Quirky Rapid Retro Silent Silly Snazzy Stealthy Super Toasty Witty Zesty Zen Atomic Breezy Bubbly Crispy Dapper Disco Flying Giant Glowing Gentle Hyper Kind Lunar Merry Misty Neon Noble Plucky Proud Shiny Smooth Solar Stellar Sunny Velvet Wise`.split(" ");
export const THINGS: readonly string[] = `Potato Duck Waffle Octopus Cactus Dino Melon Snail Pretzel Sloth Mushroom Bee Cheese Flamingo Avocado Bicycle Taco Turtle Saucer Balloon Fox Panda Koala Tiger Lion Frog Penguin Owl Otter Hedgehog Unicorn Dolphin Crab Lobster Squid Butterfly Ladybug Rabbit Raccoon Kangaroo Llama Giraffe Parrot Peacock Swan Shark Blowfish Bat Wolf Dragon Zebra Badger Seal Pizza Burger Donut Cookie Cupcake Pancake Croissant Bagel Popcorn Sushi Ramen Burrito Dumpling Fries Lollipop Honey Lemon Pineapple Strawberry Kiwi Broccoli Carrot Corn Blueberry Mango Apple Chestnut Pudding Cloud Comet Snowman Sunflower Clover Volcano Moon Rocket Robot Ghost Teapot Sock Umbrella Kite Yoyo Guitar Trumpet Drum Skateboard Scooter Tractor Sailboat Train Magnet Compass Lantern Boomerang Backpack Pencil Telescope Microscope Joystick Dice Teddy Bowling Basketball Tophat Diamond Tent`.split(" ");
/** The longest name that fits a card on a small phone. */
export const NAME_MAX = 16;

const FIRST_SET = new Set(FIRST), THING_SET = new Set(THINGS);
export const thingOf = (name: string): string => name.slice(name.indexOf(" ") + 1);

/** Whether this is a name from the lists, short enough to show. */
export function validName(name: unknown): name is string {
  if (typeof name !== "string" || name.length > NAME_MAX) return false;
  const parts = name.split(" ");
  return parts.length === 2 && FIRST_SET.has(parts[0]) && THING_SET.has(parts[1]);
}
