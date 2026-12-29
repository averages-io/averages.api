// Emoji in messages and comments. Schoology can't keep them: it takes them out when it saves, so a
// message that was only an emoji came back blank, on Schoology's own site too. So they're sent as names (":smile:", the
// ones Discord uses) and turned back into emoji when Averages reads them. A few old ones (⭐ ⏰ ™ 1️⃣) are safe as they are.
// The names: emojibase-data 18 (MIT) for the emoji Twemoji 17 draws, one emoji a line, the name it's sent as first.

let toEmoji: Map<string, string> | null = null;
const toName = new Map<string, string>();
const plain = (e: string) => e.replace(/\ufe0f/g, "");
/** Read the first time an emoji (or a ":name:") comes by. */
function names(): Map<string, string> {
  if (toEmoji) return toEmoji;
  toEmoji = new Map();
  for (const line of EMOJI.split("\n")) {
    const [emoji, ...list] = line.split(" ");
    toName.set(plain(emoji), list[0]);
    for (const n of list) if (!toEmoji.has(n)) toEmoji.set(n, emoji);
  }
  return toEmoji;
}

/**
 * The characters Schoology takes out (checked on a real account, Dec 29, 2026): everything past U+FFFF, which is most
 * emoji, and U+2600 to U+27BF (❤ ✅ ❌ ✨ ☀ ✓).
 */
const GONE = /[\u2600-\u27bf\u{10000}-\u{10FFFF}]/u;
/** Marks from there that aren't emoji, as the emoji they mean. */
const MARKS: Record<string, string> = { "✓": "✔", "✗": "❌", "✘": "❌", "☐": "⬜", "♫": "🎵", "♪": "🎵", "★": "⭐", "☆": "⭐" };
/** One whole emoji: a flag, or a picture with its skin tone and anything joined to it. */
const ONE = /[\u{1F1E6}-\u{1F1FF}]{2}|\u{1F3F4}[\u{E0020}-\u{E007F}]+|\p{Extended_Pictographic}[\ufe0f\u{1F3FB}-\u{1F3FF}]*(?:\u200d\p{Extended_Pictographic}[\ufe0f\u{1F3FB}-\u{1F3FF}]*)*/gu;

/** "Nice 😄" → "Nice :smile:". One without a name goes as its pieces, so the words after it always survive. */
export function emojiToNames(text: string): string {
  if (!GONE.test(text)) return text;
  names();
  const named = (e: string) => { const n = toName.get(plain(e)); return n ? `:${n}:` : ""; };
  return text
    .replace(/[✓✗✘☐♫♪★☆]/g, (c) => MARKS[c])
    .replace(ONE, (e) => (GONE.test(e) ? named(e) || Array.from(plain(e)).map((c) => (GONE.test(c) ? named(c) : c === "\u200d" ? "" : c)).join("") || "[emoji]" : e))
    .replace(/[\u2600-\u27bf\u{10000}-\u{10FFFF}]\ufe0f?/gu, (c) => { const k = c.normalize("NFKC"); return GONE.test(k) ? "" : k; });   // fancy letters to plain ones
}

/** "Nice :smile:" → "Nice 😄". Web addresses and any ":word:" that isn't an emoji's name stay as they are. */
export function namesToEmoji(text: string): string {
  if (!/:[a-z0-9_+-]+:/i.test(text)) return text;
  const map = names();
  return text.split(/(https?:\/\/\S+)/i).map((part, i) => {
    if (i % 2) return part;
    const name = /:([a-z0-9_+-]{1,60}):/iy;
    let out = "", at = 0;
    while (at < part.length) {
      const colon = part.indexOf(":", at);
      if (colon < 0) break;
      out += part.slice(at, colon);
      name.lastIndex = colon;
      const m = name.exec(part), emoji = m && map.get(m[1].toLowerCase());
      // a very short name or a number (":x:", ":100:") only on its own, so "a:b:c" and "1:100:5" stay as typed
      const short = !!m && m[1] !== "ox" && (m[1].length < 3 || /^\d+$/.test(m[1]));
      if (m && emoji && !(short && (/[a-z0-9]/i.test(part[colon - 1] ?? "") || /[a-z0-9]/i.test(part[colon + m[0].length] ?? "")))) {
        out += emoji;
        at = colon + m[0].length;
      } else {
        out += ":";
        at = colon + 1;
      }
    }
    return out + part.slice(at);
  }).join("");
}

const EMOJI = `😀 grinning grinning_face
😃 smiley grinning_face_with_big_eyes
😄 smile grinning_face_with_closed_eyes grinning_face_with_smiling_eyes
😁 grin beaming_face beaming_face_with_smiling_eyes
😆 laughing satisfied lol squinting_face grinning_squinting_face
😅 sweat_smile grinning_face_with_sweat
🤣 rofl rolling_on_the_floor_laughing
😂 joy lmao tears_of_joy face_with_tears_of_joy
🙂 slight_smile slightly_smiling_face
🙃 upside_down upside_down_face
🫠 melting_face melt
😉 wink winking_face
😊 blush smiling_face_with_closed_eyes smiling_face_with_smiling_eyes
😇 innocent halo smiling_face_with_halo
🥰 smiling_face_with_3_hearts smiling_face_with_three_hearts smiling_face_with_hearts
😍 heart_eyes smiling_face_with_heart_eyes
🤩 star_struck star-struck grinning_face_with_star_eyes
😘 kissing_heart blowing_a_kiss face_blowing_a_kiss
😗 kissing kissing_face
☺️ relaxed smiling_face
😚 kissing_closed_eyes kissing_face_with_closed_eyes
😙 kissing_smiling_eyes kissing_face_with_smiling_eyes
🥲 smiling_face_with_tear
😋 yum savoring_food face_savoring_food
😛 stuck_out_tongue face_with_tongue
😜 stuck_out_tongue_winking_eye winking_face_with_tongue
🤪 zany_face grinning_face_with_one_large_and_one_small_eye zany
😝 stuck_out_tongue_closed_eyes squinting_face_with_tongue
🤑 money_mouth money_mouth_face
🤗 hugging hugs hugging_face hug smiling_face_with_open_hands
🤭 face_with_hand_over_mouth hand_over_mouth smiling_face_with_smiling_eyes_and_hand_covering_mouth
🫢 face_with_open_eyes_and_hand_over_mouth face_with_open_eyes_hand_over_mouth gasp
🫣 face_with_peeking_eye peek
🤫 shushing_face face_with_finger_covering_closed_lips shush
🤔 thinking thinking_face wtf
🫡 saluting_face salute
🤐 zipper_mouth zipper_mouth_face
🤨 face_with_raised_eyebrow raised_eyebrow face_with_one_eyebrow_raised
😐 neutral_face neutral
😑 expressionless expressionless_face
😶 no_mouth face_without_mouth
🫥 dotted_line_face
😶‍🌫️ face_in_clouds in_clouds
😏 smirk smirking_face smirking
😒 unamused unamused_face
🙄 rolling_eyes roll_eyes face_with_rolling_eyes
😬 grimacing grimacing_face
😮‍💨 face_exhaling exhale exhaling
🤥 lying_face liar lying
🫨 shaking_face shaking
🙂‍↔️ head_shaking_horizontally
🙂‍↕️ head_shaking_vertically
😌 relieved relieved_face
😔 pensive pensive_face
😪 sleepy sleepy_face
🤤 drooling_face drool drooling
😴 sleeping sleeping_face
🫩 face_with_bags_under_eyes face_with_eye_bags
😷 mask medical_mask face_with_medical_mask
🤒 thermometer_face face_with_thermometer
🤕 head_bandage face_with_head_bandage
🤢 nauseated_face sick nauseated
🤮 face_vomiting vomiting_face face_with_open_mouth_vomiting vomiting
🤧 sneezing_face sneeze sneezing
🥵 hot_face hot
🥶 cold_face cold
🥴 woozy_face woozy
😵 dizzy_face knocked_out face_with_crossed_out_eyes
😵‍💫 face_with_spiral_eyes dizzy_eyes
🤯 exploding_head shocked_face_with_exploding_head
🤠 cowboy cowboy_hat_face face_with_cowboy_hat cowboy_face
🥳 partying_face hooray partying
🥸 disguised_face disguised
😎 sunglasses smiling_face_with_sunglasses sunglasses_cool too_cool
🤓 nerd nerd_face
🧐 face_with_monocle monocle_face
😕 confused confused_face
🫤 face_with_diagonal_mouth
😟 worried worried_face
🙁 slight_frown slightly_frowning_face
☹️ frowning2 frowning_face white_frowning_face
😮 open_mouth face_with_open_mouth
😯 hushed hushed_face
😲 astonished astonished_face
😳 flushed flushed_face
🫪 distorted_face
🥺 pleading_face pleading
🥹 face_holding_back_tears watery_eyes
😦 frowning frowning_face_with_open_mouth
😧 anguished anguished_face
😨 fearful fearful_face
😰 cold_sweat anxious anxious_face anxious_face_with_sweat
😥 disappointed_relieved sad_relieved_face sad_but_relieved_face
😢 cry crying_face
😭 sob loudly_crying_face
😱 scream screaming_in_fear face_screaming_in_fear
😖 confounded confounded_face
😣 persevere persevering_face
😞 disappointed disappointed_face
😓 sweat downcast_face downcast_face_with_sweat
😩 weary weary_face
😫 tired_face tired
🥱 yawning_face yawn yawning
😤 triumph nose_steam face_with_steam_from_nose
😡 rage pout enraged_face
😠 angry angry_face
🤬 face_with_symbols_over_mouth cursing_face face_with_symbols_on_mouth serious_face_with_symbols_covering_mouth censored
😈 smiling_imp smiling_face_with_horns
👿 imp angry_imp angry_face_with_horns
💀 skull skeleton
☠️ skull_crossbones skull_and_crossbones
💩 poop hankey shit poo pile_of_poo
🤡 clown clown_face
👹 japanese_ogre ogre
👺 japanese_goblin goblin
👻 ghost
👽 alien
👾 space_invader alien_monster
🤖 robot robot_face
😺 smiley_cat grinning_cat
😸 smile_cat grinning_cat_with_closed_eyes grinning_cat_with_smiling_eyes
😹 joy_cat tears_of_joy_cat cat_with_tears_of_joy
😻 heart_eyes_cat smiling_cat_with_heart_eyes
😼 smirk_cat wry_smile_cat cat_with_wry_smile
😽 kissing_cat
🙀 scream_cat weary_cat
😿 crying_cat_face crying_cat
😾 pouting_cat
🙈 see_no_evil see_no_evil_monkey
🙉 hear_no_evil hear_no_evil_monkey
🙊 speak_no_evil speak_no_evil_monkey
💌 love_letter
💘 cupid heart_with_arrow
💝 gift_heart heart_with_ribbon
💖 sparkling_heart
💗 heartpulse growing_heart
💓 heartbeat beating_heart
💞 revolving_hearts
💕 two_hearts
💟 heart_decoration
❣️ heart_exclamation heavy_heart_exclamation heavy_heart_exclamation_mark_ornament
💔 broken_heart
❤️‍🔥 heart_on_fire
❤️‍🩹 mending_heart
❤️ heart red_heart
🩷 pink_heart
🧡 orange_heart
💛 yellow_heart
💚 green_heart
💙 blue_heart
🩵 light_blue_heart
💜 purple_heart
🤎 brown_heart
🖤 black_heart
🩶 grey_heart gray_heart
🤍 white_heart
💋 kiss kiss_mark
💯 hundred_points 100
💢 anger anger_symbol
🫯 fight_cloud
💥 boom collision
💫 dizzy
💦 sweat_drops sweat_droplets
💨 dash dashing_away
🕳️ hole
💬 speech_balloon
👁️‍🗨️ eye_in_speech_bubble eye_speech_bubble eye-in-speech-bubble
🗨️ speech_left left_speech_bubble
🗯️ anger_right right_anger_bubble
💭 thought_balloon
💤 zzz
👋 wave waving_hand
👋🏻 wave_tone1
👋🏼 wave_tone2
👋🏽 wave_tone3
👋🏾 wave_tone4
👋🏿 wave_tone5
🤚 raised_back_of_hand back_of_hand
🤚🏻 raised_back_of_hand_tone1
🤚🏼 raised_back_of_hand_tone2
🤚🏽 raised_back_of_hand_tone3
🤚🏾 raised_back_of_hand_tone4
🤚🏿 raised_back_of_hand_tone5
🖐️ hand_splayed raised_hand_with_fingers_splayed hand_with_fingers_splayed
🖐🏻 hand_splayed_tone1
🖐🏼 hand_splayed_tone2
🖐🏽 hand_splayed_tone3
🖐🏾 hand_splayed_tone4
🖐🏿 hand_splayed_tone5
✋ raised_hand hand high_five
✋🏻 raised_hand_tone1
✋🏼 raised_hand_tone2
✋🏽 raised_hand_tone3
✋🏾 raised_hand_tone4
✋🏿 raised_hand_tone5
🖖 vulcan vulcan_salute raised_hand_with_part_between_middle_and_ring_fingers spock-hand
🖖🏻 vulcan_tone1
🖖🏼 vulcan_tone2
🖖🏽 vulcan_tone3
🖖🏾 vulcan_tone4
🖖🏿 vulcan_tone5
🫱 rightwards_hand
🫱🏻 rightwards_hand_tone1
🫱🏼 rightwards_hand_tone2
🫱🏽 rightwards_hand_tone3
🫱🏾 rightwards_hand_tone4
🫱🏿 rightwards_hand_tone5
🫲 leftwards_hand
🫲🏻 leftwards_hand_tone1
🫲🏼 leftwards_hand_tone2
🫲🏽 leftwards_hand_tone3
🫲🏾 leftwards_hand_tone4
🫲🏿 leftwards_hand_tone5
🫳 palm_down_hand palm_down
🫳🏻 palm_down_hand_tone1
🫳🏼 palm_down_hand_tone2
🫳🏽 palm_down_hand_tone3
🫳🏾 palm_down_hand_tone4
🫳🏿 palm_down_hand_tone5
🫴 palm_up_hand palm_up
🫴🏻 palm_up_hand_tone1
🫴🏼 palm_up_hand_tone2
🫴🏽 palm_up_hand_tone3
🫴🏾 palm_up_hand_tone4
🫴🏿 palm_up_hand_tone5
🫷 leftwards_pushing_hand
🫷🏻 leftwards_pushing_hand_tone1
🫷🏼 leftwards_pushing_hand_tone2
🫷🏽 leftwards_pushing_hand_tone3
🫷🏾 leftwards_pushing_hand_tone4
🫷🏿 leftwards_pushing_hand_tone5
🫸 rightwards_pushing_hand
🫸🏻 rightwards_pushing_hand_tone1
🫸🏼 rightwards_pushing_hand_tone2
🫸🏽 rightwards_pushing_hand_tone3
🫸🏾 rightwards_pushing_hand_tone4
🫸🏿 rightwards_pushing_hand_tone5
👌 ok_hand
👌🏻 ok_hand_tone1
👌🏼 ok_hand_tone2
👌🏽 ok_hand_tone3
👌🏾 ok_hand_tone4
👌🏿 ok_hand_tone5
🤌 pinched_fingers pinch
🤌🏻 pinched_fingers_tone1
🤌🏼 pinched_fingers_tone2
🤌🏽 pinched_fingers_tone3
🤌🏾 pinched_fingers_tone4
🤌🏿 pinched_fingers_tone5
🤏 pinching_hand
🤏🏻 pinching_hand_tone1
🤏🏼 pinching_hand_tone2
🤏🏽 pinching_hand_tone3
🤏🏾 pinching_hand_tone4
🤏🏿 pinching_hand_tone5
✌️ victory_hand v victory
✌🏻 v_tone1
✌🏼 v_tone2
✌🏽 v_tone3
✌🏾 v_tone4
✌🏿 v_tone5
🤞 fingers_crossed crossed_fingers hand_with_index_and_middle_finger_crossed hand_with_index_and_middle_fingers_crossed
🤞🏻 fingers_crossed_tone1
🤞🏼 fingers_crossed_tone2
🤞🏽 fingers_crossed_tone3
🤞🏾 fingers_crossed_tone4
🤞🏿 fingers_crossed_tone5
🫰 hand_with_index_finger_and_thumb_crossed
🫰🏻 hand_with_index_finger_and_thumb_crossed_tone1
🫰🏼 hand_with_index_finger_and_thumb_crossed_tone2
🫰🏽 hand_with_index_finger_and_thumb_crossed_tone3
🫰🏾 hand_with_index_finger_and_thumb_crossed_tone4
🫰🏿 hand_with_index_finger_and_thumb_crossed_tone5
🤟 love_you_gesture i_love_you_hand_sign
🤟🏻 love_you_gesture_tone1
🤟🏼 love_you_gesture_tone2
🤟🏽 love_you_gesture_tone3
🤟🏾 love_you_gesture_tone4
🤟🏿 love_you_gesture_tone5
🤘 metal sign_of_the_horns the_horns
🤘🏻 metal_tone1
🤘🏼 metal_tone2
🤘🏽 metal_tone3
🤘🏾 metal_tone4
🤘🏿 metal_tone5
🤙 call_me call_me_hand
🤙🏻 call_me_tone1
🤙🏼 call_me_tone2
🤙🏽 call_me_tone3
🤙🏾 call_me_tone4
🤙🏿 call_me_tone5
👈 point_left backhand_index_pointing_left
👈🏻 point_left_tone1
👈🏼 point_left_tone2
👈🏽 point_left_tone3
👈🏾 point_left_tone4
👈🏿 point_left_tone5
👉 point_right backhand_index_pointing_right
👉🏻 point_right_tone1
👉🏼 point_right_tone2
👉🏽 point_right_tone3
👉🏾 point_right_tone4
👉🏿 point_right_tone5
👆 point_up_2 backhand_index_pointing_up
👆🏻 point_up_2_tone1
👆🏼 point_up_2_tone2
👆🏽 point_up_2_tone3
👆🏾 point_up_2_tone4
👆🏿 point_up_2_tone5
🖕 middle_finger fu reversed_hand_with_middle_finger_extended
🖕🏻 middle_finger_tone1
🖕🏼 middle_finger_tone2
🖕🏽 middle_finger_tone3
🖕🏾 middle_finger_tone4
🖕🏿 middle_finger_tone5
👇 point_down backhand_index_pointing_down
👇🏻 point_down_tone1
👇🏼 point_down_tone2
👇🏽 point_down_tone3
👇🏾 point_down_tone4
👇🏿 point_down_tone5
☝️ point_up index_pointing_up
☝🏻 point_up_tone1
☝🏼 point_up_tone2
☝🏽 point_up_tone3
☝🏾 point_up_tone4
☝🏿 point_up_tone5
🫵 index_pointing_at_the_viewer point_forward
🫵🏻 index_pointing_at_the_viewer_tone1
🫵🏼 index_pointing_at_the_viewer_tone2
🫵🏽 index_pointing_at_the_viewer_tone3
🫵🏾 index_pointing_at_the_viewer_tone4
🫵🏿 index_pointing_at_the_viewer_tone5
👍 thumbsup +1 thumbup thumbs_up yes
👍🏻 thumbsup_tone1
👍🏼 thumbsup_tone2
👍🏽 thumbsup_tone3
👍🏾 thumbsup_tone4
👍🏿 thumbsup_tone5
👎 thumbsdown -1 thumbdown thumbs_down
👎🏻 thumbsdown_tone1
👎🏼 thumbsdown_tone2
👎🏽 thumbsdown_tone3
👎🏾 thumbsdown_tone4
👎🏿 thumbsdown_tone5
✊ fist fist_raised raised_fist
✊🏻 fist_tone1
✊🏼 fist_tone2
✊🏽 fist_tone3
✊🏾 fist_tone4
✊🏿 fist_tone5
👊 punch facepunch fist_oncoming oncoming_fist
👊🏻 punch_tone1
👊🏼 punch_tone2
👊🏽 punch_tone3
👊🏾 punch_tone4
👊🏿 punch_tone5
🤛 left_facing_fist fist_left left_fist left-facing_fist
🤛🏻 left_facing_fist_tone1
🤛🏼 left_facing_fist_tone2
🤛🏽 left_facing_fist_tone3
🤛🏾 left_facing_fist_tone4
🤛🏿 left_facing_fist_tone5
🤜 right_facing_fist fist_right right_fist right-facing_fist
🤜🏻 right_facing_fist_tone1
🤜🏼 right_facing_fist_tone2
🤜🏽 right_facing_fist_tone3
🤜🏾 right_facing_fist_tone4
🤜🏿 right_facing_fist_tone5
👏 clap clapping_hands
👏🏻 clap_tone1
👏🏼 clap_tone2
👏🏽 clap_tone3
👏🏾 clap_tone4
👏🏿 clap_tone5
🙌 raised_hands raising_hands
🙌🏻 raised_hands_tone1
🙌🏼 raised_hands_tone2
🙌🏽 raised_hands_tone3
🙌🏾 raised_hands_tone4
🙌🏿 raised_hands_tone5
🫶 heart_hands
🫶🏻 heart_hands_tone1
🫶🏼 heart_hands_tone2
🫶🏽 heart_hands_tone3
🫶🏾 heart_hands_tone4
🫶🏿 heart_hands_tone5
👐 open_hands
👐🏻 open_hands_tone1
👐🏼 open_hands_tone2
👐🏽 open_hands_tone3
👐🏾 open_hands_tone4
👐🏿 open_hands_tone5
🤲 palms_up_together
🤲🏻 palms_up_together_tone1
🤲🏼 palms_up_together_tone2
🤲🏽 palms_up_together_tone3
🤲🏾 palms_up_together_tone4
🤲🏿 palms_up_together_tone5
🤝 handshake shaking_hands
🤝🏻 handshake_tone1
🤝🏼 handshake_tone2
🤝🏽 handshake_tone3
🤝🏾 handshake_tone4
🤝🏿 handshake_tone5
🫱🏻‍🫲🏼 handshake_tone1_tone2
🫱🏻‍🫲🏽 handshake_tone1_tone3
🫱🏻‍🫲🏾 handshake_tone1_tone4
🫱🏻‍🫲🏿 handshake_tone1_tone5
🫱🏼‍🫲🏻 handshake_tone2_tone1
🫱🏼‍🫲🏽 handshake_tone2_tone3
🫱🏼‍🫲🏾 handshake_tone2_tone4
🫱🏼‍🫲🏿 handshake_tone2_tone5
🫱🏽‍🫲🏻 handshake_tone3_tone1
🫱🏽‍🫲🏼 handshake_tone3_tone2
🫱🏽‍🫲🏾 handshake_tone3_tone4
🫱🏽‍🫲🏿 handshake_tone3_tone5
🫱🏾‍🫲🏻 handshake_tone4_tone1
🫱🏾‍🫲🏼 handshake_tone4_tone2
🫱🏾‍🫲🏽 handshake_tone4_tone3
🫱🏾‍🫲🏿 handshake_tone4_tone5
🫱🏿‍🫲🏻 handshake_tone5_tone1
🫱🏿‍🫲🏼 handshake_tone5_tone2
🫱🏿‍🫲🏽 handshake_tone5_tone3
🫱🏿‍🫲🏾 handshake_tone5_tone4
🙏 pray folded_hands
🙏🏻 pray_tone1
🙏🏼 pray_tone2
🙏🏽 pray_tone3
🙏🏾 pray_tone4
🙏🏿 pray_tone5
✍️ writing_hand
✍🏻 writing_hand_tone1
✍🏼 writing_hand_tone2
✍🏽 writing_hand_tone3
✍🏾 writing_hand_tone4
✍🏿 writing_hand_tone5
💅 nail_care nail_polish
💅🏻 nail_care_tone1
💅🏼 nail_care_tone2
💅🏽 nail_care_tone3
💅🏾 nail_care_tone4
💅🏿 nail_care_tone5
🤳 selfie
🤳🏻 selfie_tone1
🤳🏼 selfie_tone2
🤳🏽 selfie_tone3
🤳🏾 selfie_tone4
🤳🏿 selfie_tone5
💪 muscle flexed_biceps right_bicep
💪🏻 muscle_tone1
💪🏼 muscle_tone2
💪🏽 muscle_tone3
💪🏾 muscle_tone4
💪🏿 muscle_tone5
🦾 mechanical_arm
🦿 mechanical_leg
🦵 leg
🦵🏻 leg_tone1
🦵🏼 leg_tone2
🦵🏽 leg_tone3
🦵🏾 leg_tone4
🦵🏿 leg_tone5
🦶 foot
🦶🏻 foot_tone1
🦶🏼 foot_tone2
🦶🏽 foot_tone3
🦶🏾 foot_tone4
🦶🏿 foot_tone5
👂 ear
👂🏻 ear_tone1
👂🏼 ear_tone2
👂🏽 ear_tone3
👂🏾 ear_tone4
👂🏿 ear_tone5
🦻 ear_with_hearing_aid hearing_aid
🦻🏻 ear_with_hearing_aid_tone1
🦻🏼 ear_with_hearing_aid_tone2
🦻🏽 ear_with_hearing_aid_tone3
🦻🏾 ear_with_hearing_aid_tone4
🦻🏿 ear_with_hearing_aid_tone5
👃 nose
👃🏻 nose_tone1
👃🏼 nose_tone2
👃🏽 nose_tone3
👃🏾 nose_tone4
👃🏿 nose_tone5
🧠 brain
🫀 anatomical_heart
🫁 lungs
🦷 tooth
🦴 bone
👀 eyes
👁️ eye
👅 tongue
👄 lips mouth
🫦 biting_lip
👶 baby
👶🏻 baby_tone1
👶🏼 baby_tone2
👶🏽 baby_tone3
👶🏾 baby_tone4
👶🏿 baby_tone5
🧒 child
🧒🏻 child_tone1
🧒🏼 child_tone2
🧒🏽 child_tone3
🧒🏾 child_tone4
🧒🏿 child_tone5
👦 boy
👦🏻 boy_tone1
👦🏼 boy_tone2
👦🏽 boy_tone3
👦🏾 boy_tone4
👦🏿 boy_tone5
👧 girl
👧🏻 girl_tone1
👧🏼 girl_tone2
👧🏽 girl_tone3
👧🏾 girl_tone4
👧🏿 girl_tone5
🧑 adult person
🧑🏻 adult_tone1
🧑🏼 adult_tone2
🧑🏽 adult_tone3
🧑🏾 adult_tone4
🧑🏿 adult_tone5
👱 blond_haired_person person_with_blond_hair blond_haired person_blond_hair
👱🏻 blond_haired_person_tone1
👱🏼 blond_haired_person_tone2
👱🏽 blond_haired_person_tone3
👱🏾 blond_haired_person_tone4
👱🏿 blond_haired_person_tone5
👨 man
👨🏻 man_tone1
👨🏼 man_tone2
👨🏽 man_tone3
👨🏾 man_tone4
👨🏿 man_tone5
🧔 bearded_person person_beard person_bearded
🧔🏻 bearded_person_tone1
🧔🏼 bearded_person_tone2
🧔🏽 bearded_person_tone3
🧔🏾 bearded_person_tone4
🧔🏿 bearded_person_tone5
🧔‍♂️ man_beard man_with_beard man_bearded
🧔🏻‍♂️ man_tone1_beard
🧔🏼‍♂️ man_tone2_beard
🧔🏽‍♂️ man_tone3_beard
🧔🏾‍♂️ man_tone4_beard
🧔🏿‍♂️ man_tone5_beard
🧔‍♀️ woman_beard woman_with_beard woman_bearded
🧔🏻‍♀️ woman_tone1_beard
🧔🏼‍♀️ woman_tone2_beard
🧔🏽‍♀️ woman_tone3_beard
🧔🏾‍♀️ woman_tone4_beard
🧔🏿‍♀️ woman_tone5_beard
👨‍🦰 man_red_haired red_haired_man man_red_hair
👨🏻‍🦰 man_red_haired_tone1
👨🏼‍🦰 man_red_haired_tone2
👨🏽‍🦰 man_red_haired_tone3
👨🏾‍🦰 man_red_haired_tone4
👨🏿‍🦰 man_red_haired_tone5
👨‍🦱 man_curly_haired curly_haired_man man_curly_hair
👨🏻‍🦱 man_curly_haired_tone1
👨🏼‍🦱 man_curly_haired_tone2
👨🏽‍🦱 man_curly_haired_tone3
👨🏾‍🦱 man_curly_haired_tone4
👨🏿‍🦱 man_curly_haired_tone5
👨‍🦳 man_white_haired white_haired_man man_white_hair
👨🏻‍🦳 man_white_haired_tone1
👨🏼‍🦳 man_white_haired_tone2
👨🏽‍🦳 man_white_haired_tone3
👨🏾‍🦳 man_white_haired_tone4
👨🏿‍🦳 man_white_haired_tone5
👨‍🦲 man_bald bald_man
👨🏻‍🦲 man_bald_tone1
👨🏼‍🦲 man_bald_tone2
👨🏽‍🦲 man_bald_tone3
👨🏾‍🦲 man_bald_tone4
👨🏿‍🦲 man_bald_tone5
👩 woman
👩🏻 woman_tone1
👩🏼 woman_tone2
👩🏽 woman_tone3
👩🏾 woman_tone4
👩🏿 woman_tone5
👩‍🦰 woman_red_haired red_haired_woman woman_red_hair
👩🏻‍🦰 woman_red_haired_tone1
👩🏼‍🦰 woman_red_haired_tone2
👩🏽‍🦰 woman_red_haired_tone3
👩🏾‍🦰 woman_red_haired_tone4
👩🏿‍🦰 woman_red_haired_tone5
🧑‍🦰 person_red_hair red_haired_person red_haired
🧑🏻‍🦰 person_tone1_red_hair
🧑🏼‍🦰 person_tone2_red_hair
🧑🏽‍🦰 person_tone3_red_hair
🧑🏾‍🦰 person_tone4_red_hair
🧑🏿‍🦰 person_tone5_red_hair
👩‍🦱 woman_curly_haired curly_haired_woman woman_curly_hair
👩🏻‍🦱 woman_curly_haired_tone1
👩🏼‍🦱 woman_curly_haired_tone2
👩🏽‍🦱 woman_curly_haired_tone3
👩🏾‍🦱 woman_curly_haired_tone4
👩🏿‍🦱 woman_curly_haired_tone5
🧑‍🦱 person_curly_hair curly_haired_person curly_haired
🧑🏻‍🦱 person_tone1_curly_hair
🧑🏼‍🦱 person_tone2_curly_hair
🧑🏽‍🦱 person_tone3_curly_hair
🧑🏾‍🦱 person_tone4_curly_hair
🧑🏿‍🦱 person_tone5_curly_hair
👩‍🦳 woman_white_haired white_haired_woman woman_white_hair
👩🏻‍🦳 woman_white_haired_tone1
👩🏼‍🦳 woman_white_haired_tone2
👩🏽‍🦳 woman_white_haired_tone3
👩🏾‍🦳 woman_white_haired_tone4
👩🏿‍🦳 woman_white_haired_tone5
🧑‍🦳 person_white_hair white_haired_person white_haired
🧑🏻‍🦳 person_tone1_white_hair
🧑🏼‍🦳 person_tone2_white_hair
🧑🏽‍🦳 person_tone3_white_hair
🧑🏾‍🦳 person_tone4_white_hair
🧑🏿‍🦳 person_tone5_white_hair
👩‍🦲 woman_bald bald_woman
👩🏻‍🦲 woman_bald_tone1
👩🏼‍🦲 woman_bald_tone2
👩🏽‍🦲 woman_bald_tone3
👩🏾‍🦲 woman_bald_tone4
👩🏿‍🦲 woman_bald_tone5
🧑‍🦲 person_bald bald_person bald
🧑🏻‍🦲 person_tone1_bald
🧑🏼‍🦲 person_tone2_bald
🧑🏽‍🦲 person_tone3_bald
🧑🏾‍🦲 person_tone4_bald
🧑🏿‍🦲 person_tone5_bald
👱‍♀️ blond-haired_woman blond_haired_woman blonde_woman blond-haired-woman woman_blond_haired woman_blond_hair
👱🏻‍♀️ blond-haired_woman_tone1
👱🏼‍♀️ blond-haired_woman_tone2
👱🏽‍♀️ blond-haired_woman_tone3
👱🏾‍♀️ blond-haired_woman_tone4
👱🏿‍♀️ blond-haired_woman_tone5
👱‍♂️ blond-haired_man blond_haired_man blond-haired-man man_blond_haired man_blond_hair
👱🏻‍♂️ blond-haired_man_tone1
👱🏼‍♂️ blond-haired_man_tone2
👱🏽‍♂️ blond-haired_man_tone3
👱🏾‍♂️ blond-haired_man_tone4
👱🏿‍♂️ blond-haired_man_tone5
🧓 older_adult older_person
🧓🏻 older_adult_tone1
🧓🏼 older_adult_tone2
🧓🏽 older_adult_tone3
🧓🏾 older_adult_tone4
🧓🏿 older_adult_tone5
👴 older_man old_man
👴🏻 older_man_tone1
👴🏼 older_man_tone2
👴🏽 older_man_tone3
👴🏾 older_man_tone4
👴🏿 older_man_tone5
👵 older_woman grandma old_woman
👵🏻 older_woman_tone1
👵🏼 older_woman_tone2
👵🏽 older_woman_tone3
👵🏾 older_woman_tone4
👵🏿 older_woman_tone5
🙍 person_frowning frowning_person
🙍🏻 person_frowning_tone1
🙍🏼 person_frowning_tone2
🙍🏽 person_frowning_tone3
🙍🏾 person_frowning_tone4
🙍🏿 person_frowning_tone5
🙍‍♂️ man_frowning frowning_man man-frowning
🙍🏻‍♂️ man_frowning_tone1
🙍🏼‍♂️ man_frowning_tone2
🙍🏽‍♂️ man_frowning_tone3
🙍🏾‍♂️ man_frowning_tone4
🙍🏿‍♂️ man_frowning_tone5
🙍‍♀️ woman_frowning frowning_woman woman-frowning
🙍🏻‍♀️ woman_frowning_tone1
🙍🏼‍♀️ woman_frowning_tone2
🙍🏽‍♀️ woman_frowning_tone3
🙍🏾‍♀️ woman_frowning_tone4
🙍🏿‍♀️ woman_frowning_tone5
🙎 person_pouting pouting_face person_with_pouting_face pouting
🙎🏻 person_pouting_tone1
🙎🏼 person_pouting_tone2
🙎🏽 person_pouting_tone3
🙎🏾 person_pouting_tone4
🙎🏿 person_pouting_tone5
🙎‍♂️ man_pouting pouting_man man-pouting
🙎🏻‍♂️ man_pouting_tone1
🙎🏼‍♂️ man_pouting_tone2
🙎🏽‍♂️ man_pouting_tone3
🙎🏾‍♂️ man_pouting_tone4
🙎🏿‍♂️ man_pouting_tone5
🙎‍♀️ woman_pouting pouting_woman woman-pouting
🙎🏻‍♀️ woman_pouting_tone1
🙎🏼‍♀️ woman_pouting_tone2
🙎🏽‍♀️ woman_pouting_tone3
🙎🏾‍♀️ woman_pouting_tone4
🙎🏿‍♀️ woman_pouting_tone5
🙅 person_gesturing_no no_good
🙅🏻 person_gesturing_no_tone1
🙅🏼 person_gesturing_no_tone2
🙅🏽 person_gesturing_no_tone3
🙅🏾 person_gesturing_no_tone4
🙅🏿 person_gesturing_no_tone5
🙅‍♂️ man_gesturing_no ng_man no_good_man man-gesturing-no
🙅🏻‍♂️ man_gesturing_no_tone1
🙅🏼‍♂️ man_gesturing_no_tone2
🙅🏽‍♂️ man_gesturing_no_tone3
🙅🏾‍♂️ man_gesturing_no_tone4
🙅🏿‍♂️ man_gesturing_no_tone5
🙅‍♀️ woman_gesturing_no ng_woman no_good_woman woman-gesturing-no
🙅🏻‍♀️ woman_gesturing_no_tone1
🙅🏼‍♀️ woman_gesturing_no_tone2
🙅🏽‍♀️ woman_gesturing_no_tone3
🙅🏾‍♀️ woman_gesturing_no_tone4
🙅🏿‍♀️ woman_gesturing_no_tone5
🙆 person_gesturing_ok ok_person all_good
🙆🏻 person_gesturing_ok_tone1
🙆🏼 person_gesturing_ok_tone2
🙆🏽 person_gesturing_ok_tone3
🙆🏾 person_gesturing_ok_tone4
🙆🏿 person_gesturing_ok_tone5
🙆‍♂️ man_gesturing_ok ok_man man-gesturing-ok
🙆🏻‍♂️ man_gesturing_ok_tone1
🙆🏼‍♂️ man_gesturing_ok_tone2
🙆🏽‍♂️ man_gesturing_ok_tone3
🙆🏾‍♂️ man_gesturing_ok_tone4
🙆🏿‍♂️ man_gesturing_ok_tone5
🙆‍♀️ woman_gesturing_ok ok_woman woman-gesturing-ok
🙆🏻‍♀️ woman_gesturing_ok_tone1
🙆🏼‍♀️ woman_gesturing_ok_tone2
🙆🏽‍♀️ woman_gesturing_ok_tone3
🙆🏾‍♀️ woman_gesturing_ok_tone4
🙆🏿‍♀️ woman_gesturing_ok_tone5
💁 person_tipping_hand information_desk_person tipping_hand_person
💁🏻 person_tipping_hand_tone1
💁🏼 person_tipping_hand_tone2
💁🏽 person_tipping_hand_tone3
💁🏾 person_tipping_hand_tone4
💁🏿 person_tipping_hand_tone5
💁‍♂️ man_tipping_hand sassy_man tipping_hand_man man-tipping-hand
💁🏻‍♂️ man_tipping_hand_tone1
💁🏼‍♂️ man_tipping_hand_tone2
💁🏽‍♂️ man_tipping_hand_tone3
💁🏾‍♂️ man_tipping_hand_tone4
💁🏿‍♂️ man_tipping_hand_tone5
💁‍♀️ woman_tipping_hand sassy_woman tipping_hand_woman woman-tipping-hand
💁🏻‍♀️ woman_tipping_hand_tone1
💁🏼‍♀️ woman_tipping_hand_tone2
💁🏽‍♀️ woman_tipping_hand_tone3
💁🏾‍♀️ woman_tipping_hand_tone4
💁🏿‍♀️ woman_tipping_hand_tone5
🙋 person_raising_hand raising_hand
🙋🏻 person_raising_hand_tone1
🙋🏼 person_raising_hand_tone2
🙋🏽 person_raising_hand_tone3
🙋🏾 person_raising_hand_tone4
🙋🏿 person_raising_hand_tone5
🙋‍♂️ man_raising_hand raising_hand_man man-raising-hand
🙋🏻‍♂️ man_raising_hand_tone1
🙋🏼‍♂️ man_raising_hand_tone2
🙋🏽‍♂️ man_raising_hand_tone3
🙋🏾‍♂️ man_raising_hand_tone4
🙋🏿‍♂️ man_raising_hand_tone5
🙋‍♀️ woman_raising_hand raising_hand_woman woman-raising-hand
🙋🏻‍♀️ woman_raising_hand_tone1
🙋🏼‍♀️ woman_raising_hand_tone2
🙋🏽‍♀️ woman_raising_hand_tone3
🙋🏾‍♀️ woman_raising_hand_tone4
🙋🏿‍♀️ woman_raising_hand_tone5
🧏 deaf_person
🧏🏻 deaf_person_tone1
🧏🏼 deaf_person_tone2
🧏🏽 deaf_person_tone3
🧏🏾 deaf_person_tone4
🧏🏿 deaf_person_tone5
🧏‍♂️ deaf_man
🧏🏻‍♂️ deaf_man_tone1
🧏🏼‍♂️ deaf_man_tone2
🧏🏽‍♂️ deaf_man_tone3
🧏🏾‍♂️ deaf_man_tone4
🧏🏿‍♂️ deaf_man_tone5
🧏‍♀️ deaf_woman
🧏🏻‍♀️ deaf_woman_tone1
🧏🏼‍♀️ deaf_woman_tone2
🧏🏽‍♀️ deaf_woman_tone3
🧏🏾‍♀️ deaf_woman_tone4
🧏🏿‍♀️ deaf_woman_tone5
🙇 person_bowing bow
🙇🏻 person_bowing_tone1
🙇🏼 person_bowing_tone2
🙇🏽 person_bowing_tone3
🙇🏾 person_bowing_tone4
🙇🏿 person_bowing_tone5
🙇‍♂️ man_bowing bowing_man man-bowing
🙇🏻‍♂️ man_bowing_tone1
🙇🏼‍♂️ man_bowing_tone2
🙇🏽‍♂️ man_bowing_tone3
🙇🏾‍♂️ man_bowing_tone4
🙇🏿‍♂️ man_bowing_tone5
🙇‍♀️ woman_bowing bowing_woman woman-bowing
🙇🏻‍♀️ woman_bowing_tone1
🙇🏼‍♀️ woman_bowing_tone2
🙇🏽‍♀️ woman_bowing_tone3
🙇🏾‍♀️ woman_bowing_tone4
🙇🏿‍♀️ woman_bowing_tone5
🤦 person_facepalming facepalm face_palm
🤦🏻 person_facepalming_tone1
🤦🏼 person_facepalming_tone2
🤦🏽 person_facepalming_tone3
🤦🏾 person_facepalming_tone4
🤦🏿 person_facepalming_tone5
🤦‍♂️ man_facepalming man-facepalming
🤦🏻‍♂️ man_facepalming_tone1
🤦🏼‍♂️ man_facepalming_tone2
🤦🏽‍♂️ man_facepalming_tone3
🤦🏾‍♂️ man_facepalming_tone4
🤦🏿‍♂️ man_facepalming_tone5
🤦‍♀️ woman_facepalming woman-facepalming
🤦🏻‍♀️ woman_facepalming_tone1
🤦🏼‍♀️ woman_facepalming_tone2
🤦🏽‍♀️ woman_facepalming_tone3
🤦🏾‍♀️ woman_facepalming_tone4
🤦🏿‍♀️ woman_facepalming_tone5
🤷 person_shrugging shrug
🤷🏻 person_shrugging_tone1
🤷🏼 person_shrugging_tone2
🤷🏽 person_shrugging_tone3
🤷🏾 person_shrugging_tone4
🤷🏿 person_shrugging_tone5
🤷‍♂️ man_shrugging man-shrugging
🤷🏻‍♂️ man_shrugging_tone1
🤷🏼‍♂️ man_shrugging_tone2
🤷🏽‍♂️ man_shrugging_tone3
🤷🏾‍♂️ man_shrugging_tone4
🤷🏿‍♂️ man_shrugging_tone5
🤷‍♀️ woman_shrugging woman-shrugging
🤷🏻‍♀️ woman_shrugging_tone1
🤷🏼‍♀️ woman_shrugging_tone2
🤷🏽‍♀️ woman_shrugging_tone3
🤷🏾‍♀️ woman_shrugging_tone4
🤷🏿‍♀️ woman_shrugging_tone5
🧑‍⚕️ health_worker
🧑🏻‍⚕️ health_worker_tone1
🧑🏼‍⚕️ health_worker_tone2
🧑🏽‍⚕️ health_worker_tone3
🧑🏾‍⚕️ health_worker_tone4
🧑🏿‍⚕️ health_worker_tone5
👨‍⚕️ man_health_worker male-doctor
👨🏻‍⚕️ man_health_worker_tone1
👨🏼‍⚕️ man_health_worker_tone2
👨🏽‍⚕️ man_health_worker_tone3
👨🏾‍⚕️ man_health_worker_tone4
👨🏿‍⚕️ man_health_worker_tone5
👩‍⚕️ woman_health_worker female-doctor
👩🏻‍⚕️ woman_health_worker_tone1
👩🏼‍⚕️ woman_health_worker_tone2
👩🏽‍⚕️ woman_health_worker_tone3
👩🏾‍⚕️ woman_health_worker_tone4
👩🏿‍⚕️ woman_health_worker_tone5
🧑‍🎓 student
🧑🏻‍🎓 student_tone1
🧑🏼‍🎓 student_tone2
🧑🏽‍🎓 student_tone3
🧑🏾‍🎓 student_tone4
🧑🏿‍🎓 student_tone5
👨‍🎓 man_student male-student
👨🏻‍🎓 man_student_tone1
👨🏼‍🎓 man_student_tone2
👨🏽‍🎓 man_student_tone3
👨🏾‍🎓 man_student_tone4
👨🏿‍🎓 man_student_tone5
👩‍🎓 woman_student female-student
👩🏻‍🎓 woman_student_tone1
👩🏼‍🎓 woman_student_tone2
👩🏽‍🎓 woman_student_tone3
👩🏾‍🎓 woman_student_tone4
👩🏿‍🎓 woman_student_tone5
🧑‍🏫 teacher
🧑🏻‍🏫 teacher_tone1
🧑🏼‍🏫 teacher_tone2
🧑🏽‍🏫 teacher_tone3
🧑🏾‍🏫 teacher_tone4
🧑🏿‍🏫 teacher_tone5
👨‍🏫 man_teacher male-teacher
👨🏻‍🏫 man_teacher_tone1
👨🏼‍🏫 man_teacher_tone2
👨🏽‍🏫 man_teacher_tone3
👨🏾‍🏫 man_teacher_tone4
👨🏿‍🏫 man_teacher_tone5
👩‍🏫 woman_teacher female-teacher
👩🏻‍🏫 woman_teacher_tone1
👩🏼‍🏫 woman_teacher_tone2
👩🏽‍🏫 woman_teacher_tone3
👩🏾‍🏫 woman_teacher_tone4
👩🏿‍🏫 woman_teacher_tone5
🧑‍⚖️ judge
🧑🏻‍⚖️ judge_tone1
🧑🏼‍⚖️ judge_tone2
🧑🏽‍⚖️ judge_tone3
🧑🏾‍⚖️ judge_tone4
🧑🏿‍⚖️ judge_tone5
👨‍⚖️ man_judge male-judge
👨🏻‍⚖️ man_judge_tone1
👨🏼‍⚖️ man_judge_tone2
👨🏽‍⚖️ man_judge_tone3
👨🏾‍⚖️ man_judge_tone4
👨🏿‍⚖️ man_judge_tone5
👩‍⚖️ woman_judge female-judge
👩🏻‍⚖️ woman_judge_tone1
👩🏼‍⚖️ woman_judge_tone2
👩🏽‍⚖️ woman_judge_tone3
👩🏾‍⚖️ woman_judge_tone4
👩🏿‍⚖️ woman_judge_tone5
🧑‍🌾 farmer
🧑🏻‍🌾 farmer_tone1
🧑🏼‍🌾 farmer_tone2
🧑🏽‍🌾 farmer_tone3
🧑🏾‍🌾 farmer_tone4
🧑🏿‍🌾 farmer_tone5
👨‍🌾 man_farmer male-farmer
👨🏻‍🌾 man_farmer_tone1
👨🏼‍🌾 man_farmer_tone2
👨🏽‍🌾 man_farmer_tone3
👨🏾‍🌾 man_farmer_tone4
👨🏿‍🌾 man_farmer_tone5
👩‍🌾 woman_farmer female-farmer
👩🏻‍🌾 woman_farmer_tone1
👩🏼‍🌾 woman_farmer_tone2
👩🏽‍🌾 woman_farmer_tone3
👩🏾‍🌾 woman_farmer_tone4
👩🏿‍🌾 woman_farmer_tone5
🧑‍🍳 cook
🧑🏻‍🍳 cook_tone1
🧑🏼‍🍳 cook_tone2
🧑🏽‍🍳 cook_tone3
🧑🏾‍🍳 cook_tone4
🧑🏿‍🍳 cook_tone5
👨‍🍳 man_cook male-cook
👨🏻‍🍳 man_cook_tone1
👨🏼‍🍳 man_cook_tone2
👨🏽‍🍳 man_cook_tone3
👨🏾‍🍳 man_cook_tone4
👨🏿‍🍳 man_cook_tone5
👩‍🍳 woman_cook female-cook
👩🏻‍🍳 woman_cook_tone1
👩🏼‍🍳 woman_cook_tone2
👩🏽‍🍳 woman_cook_tone3
👩🏾‍🍳 woman_cook_tone4
👩🏿‍🍳 woman_cook_tone5
🧑‍🔧 mechanic
🧑🏻‍🔧 mechanic_tone1
🧑🏼‍🔧 mechanic_tone2
🧑🏽‍🔧 mechanic_tone3
🧑🏾‍🔧 mechanic_tone4
🧑🏿‍🔧 mechanic_tone5
👨‍🔧 man_mechanic male-mechanic
👨🏻‍🔧 man_mechanic_tone1
👨🏼‍🔧 man_mechanic_tone2
👨🏽‍🔧 man_mechanic_tone3
👨🏾‍🔧 man_mechanic_tone4
👨🏿‍🔧 man_mechanic_tone5
👩‍🔧 woman_mechanic female-mechanic
👩🏻‍🔧 woman_mechanic_tone1
👩🏼‍🔧 woman_mechanic_tone2
👩🏽‍🔧 woman_mechanic_tone3
👩🏾‍🔧 woman_mechanic_tone4
👩🏿‍🔧 woman_mechanic_tone5
🧑‍🏭 factory_worker
🧑🏻‍🏭 factory_worker_tone1
🧑🏼‍🏭 factory_worker_tone2
🧑🏽‍🏭 factory_worker_tone3
🧑🏾‍🏭 factory_worker_tone4
🧑🏿‍🏭 factory_worker_tone5
👨‍🏭 man_factory_worker male-factory-worker
👨🏻‍🏭 man_factory_worker_tone1
👨🏼‍🏭 man_factory_worker_tone2
👨🏽‍🏭 man_factory_worker_tone3
👨🏾‍🏭 man_factory_worker_tone4
👨🏿‍🏭 man_factory_worker_tone5
👩‍🏭 woman_factory_worker female-factory-worker
👩🏻‍🏭 woman_factory_worker_tone1
👩🏼‍🏭 woman_factory_worker_tone2
👩🏽‍🏭 woman_factory_worker_tone3
👩🏾‍🏭 woman_factory_worker_tone4
👩🏿‍🏭 woman_factory_worker_tone5
🧑‍💼 office_worker
🧑🏻‍💼 office_worker_tone1
🧑🏼‍💼 office_worker_tone2
🧑🏽‍💼 office_worker_tone3
🧑🏾‍💼 office_worker_tone4
🧑🏿‍💼 office_worker_tone5
👨‍💼 man_office_worker male-office-worker
👨🏻‍💼 man_office_worker_tone1
👨🏼‍💼 man_office_worker_tone2
👨🏽‍💼 man_office_worker_tone3
👨🏾‍💼 man_office_worker_tone4
👨🏿‍💼 man_office_worker_tone5
👩‍💼 woman_office_worker female-office-worker
👩🏻‍💼 woman_office_worker_tone1
👩🏼‍💼 woman_office_worker_tone2
👩🏽‍💼 woman_office_worker_tone3
👩🏾‍💼 woman_office_worker_tone4
👩🏿‍💼 woman_office_worker_tone5
🧑‍🔬 scientist
🧑🏻‍🔬 scientist_tone1
🧑🏼‍🔬 scientist_tone2
🧑🏽‍🔬 scientist_tone3
🧑🏾‍🔬 scientist_tone4
🧑🏿‍🔬 scientist_tone5
👨‍🔬 man_scientist male-scientist
👨🏻‍🔬 man_scientist_tone1
👨🏼‍🔬 man_scientist_tone2
👨🏽‍🔬 man_scientist_tone3
👨🏾‍🔬 man_scientist_tone4
👨🏿‍🔬 man_scientist_tone5
👩‍🔬 woman_scientist female-scientist
👩🏻‍🔬 woman_scientist_tone1
👩🏼‍🔬 woman_scientist_tone2
👩🏽‍🔬 woman_scientist_tone3
👩🏾‍🔬 woman_scientist_tone4
👩🏿‍🔬 woman_scientist_tone5
🧑‍💻 technologist
🧑🏻‍💻 technologist_tone1
🧑🏼‍💻 technologist_tone2
🧑🏽‍💻 technologist_tone3
🧑🏾‍💻 technologist_tone4
🧑🏿‍💻 technologist_tone5
👨‍💻 man_technologist male-technologist
👨🏻‍💻 man_technologist_tone1
👨🏼‍💻 man_technologist_tone2
👨🏽‍💻 man_technologist_tone3
👨🏾‍💻 man_technologist_tone4
👨🏿‍💻 man_technologist_tone5
👩‍💻 woman_technologist female-technologist
👩🏻‍💻 woman_technologist_tone1
👩🏼‍💻 woman_technologist_tone2
👩🏽‍💻 woman_technologist_tone3
👩🏾‍💻 woman_technologist_tone4
👩🏿‍💻 woman_technologist_tone5
🧑‍🎤 singer
🧑🏻‍🎤 singer_tone1
🧑🏼‍🎤 singer_tone2
🧑🏽‍🎤 singer_tone3
🧑🏾‍🎤 singer_tone4
🧑🏿‍🎤 singer_tone5
👨‍🎤 man_singer male-singer
👨🏻‍🎤 man_singer_tone1
👨🏼‍🎤 man_singer_tone2
👨🏽‍🎤 man_singer_tone3
👨🏾‍🎤 man_singer_tone4
👨🏿‍🎤 man_singer_tone5
👩‍🎤 woman_singer female-singer
👩🏻‍🎤 woman_singer_tone1
👩🏼‍🎤 woman_singer_tone2
👩🏽‍🎤 woman_singer_tone3
👩🏾‍🎤 woman_singer_tone4
👩🏿‍🎤 woman_singer_tone5
🧑‍🎨 artist
🧑🏻‍🎨 artist_tone1
🧑🏼‍🎨 artist_tone2
🧑🏽‍🎨 artist_tone3
🧑🏾‍🎨 artist_tone4
🧑🏿‍🎨 artist_tone5
👨‍🎨 man_artist male-artist
👨🏻‍🎨 man_artist_tone1
👨🏼‍🎨 man_artist_tone2
👨🏽‍🎨 man_artist_tone3
👨🏾‍🎨 man_artist_tone4
👨🏿‍🎨 man_artist_tone5
👩‍🎨 woman_artist female-artist
👩🏻‍🎨 woman_artist_tone1
👩🏼‍🎨 woman_artist_tone2
👩🏽‍🎨 woman_artist_tone3
👩🏾‍🎨 woman_artist_tone4
👩🏿‍🎨 woman_artist_tone5
🧑‍✈️ pilot
🧑🏻‍✈️ pilot_tone1
🧑🏼‍✈️ pilot_tone2
🧑🏽‍✈️ pilot_tone3
🧑🏾‍✈️ pilot_tone4
🧑🏿‍✈️ pilot_tone5
👨‍✈️ man_pilot male-pilot
👨🏻‍✈️ man_pilot_tone1
👨🏼‍✈️ man_pilot_tone2
👨🏽‍✈️ man_pilot_tone3
👨🏾‍✈️ man_pilot_tone4
👨🏿‍✈️ man_pilot_tone5
👩‍✈️ woman_pilot female-pilot
👩🏻‍✈️ woman_pilot_tone1
👩🏼‍✈️ woman_pilot_tone2
👩🏽‍✈️ woman_pilot_tone3
👩🏾‍✈️ woman_pilot_tone4
👩🏿‍✈️ woman_pilot_tone5
🧑‍🚀 astronaut
🧑🏻‍🚀 astronaut_tone1
🧑🏼‍🚀 astronaut_tone2
🧑🏽‍🚀 astronaut_tone3
🧑🏾‍🚀 astronaut_tone4
🧑🏿‍🚀 astronaut_tone5
👨‍🚀 man_astronaut male-astronaut
👨🏻‍🚀 man_astronaut_tone1
👨🏼‍🚀 man_astronaut_tone2
👨🏽‍🚀 man_astronaut_tone3
👨🏾‍🚀 man_astronaut_tone4
👨🏿‍🚀 man_astronaut_tone5
👩‍🚀 woman_astronaut female-astronaut
👩🏻‍🚀 woman_astronaut_tone1
👩🏼‍🚀 woman_astronaut_tone2
👩🏽‍🚀 woman_astronaut_tone3
👩🏾‍🚀 woman_astronaut_tone4
👩🏿‍🚀 woman_astronaut_tone5
🧑‍🚒 firefighter
🧑🏻‍🚒 firefighter_tone1
🧑🏼‍🚒 firefighter_tone2
🧑🏽‍🚒 firefighter_tone3
🧑🏾‍🚒 firefighter_tone4
🧑🏿‍🚒 firefighter_tone5
👨‍🚒 man_firefighter male-firefighter
👨🏻‍🚒 man_firefighter_tone1
👨🏼‍🚒 man_firefighter_tone2
👨🏽‍🚒 man_firefighter_tone3
👨🏾‍🚒 man_firefighter_tone4
👨🏿‍🚒 man_firefighter_tone5
👩‍🚒 woman_firefighter female-firefighter
👩🏻‍🚒 woman_firefighter_tone1
👩🏼‍🚒 woman_firefighter_tone2
👩🏽‍🚒 woman_firefighter_tone3
👩🏾‍🚒 woman_firefighter_tone4
👩🏿‍🚒 woman_firefighter_tone5
👮 police_officer cop
👮🏻 police_officer_tone1
👮🏼 police_officer_tone2
👮🏽 police_officer_tone3
👮🏾 police_officer_tone4
👮🏿 police_officer_tone5
👮‍♂️ man_police_officer policeman male-police-officer
👮🏻‍♂️ man_police_officer_tone1
👮🏼‍♂️ man_police_officer_tone2
👮🏽‍♂️ man_police_officer_tone3
👮🏾‍♂️ man_police_officer_tone4
👮🏿‍♂️ man_police_officer_tone5
👮‍♀️ woman_police_officer policewoman female-police-officer
👮🏻‍♀️ woman_police_officer_tone1
👮🏼‍♀️ woman_police_officer_tone2
👮🏽‍♀️ woman_police_officer_tone3
👮🏾‍♀️ woman_police_officer_tone4
👮🏿‍♀️ woman_police_officer_tone5
🕵️ detective spy sleuth_or_spy
🕵🏻 detective_tone1
🕵🏼 detective_tone2
🕵🏽 detective_tone3
🕵🏾 detective_tone4
🕵🏿 detective_tone5
🕵️‍♂️ man_detective male_detective male-detective
🕵🏻‍♂️ man_detective_tone1
🕵🏼‍♂️ man_detective_tone2
🕵🏽‍♂️ man_detective_tone3
🕵🏾‍♂️ man_detective_tone4
🕵🏿‍♂️ man_detective_tone5
🕵️‍♀️ woman_detective female_detective female-detective
🕵🏻‍♀️ woman_detective_tone1
🕵🏼‍♀️ woman_detective_tone2
🕵🏽‍♀️ woman_detective_tone3
🕵🏾‍♀️ woman_detective_tone4
🕵🏿‍♀️ woman_detective_tone5
💂 guard
💂🏻 guard_tone1
💂🏼 guard_tone2
💂🏽 guard_tone3
💂🏾 guard_tone4
💂🏿 guard_tone5
💂‍♂️ man_guard guardsman male-guard
💂🏻‍♂️ man_guard_tone1
💂🏼‍♂️ man_guard_tone2
💂🏽‍♂️ man_guard_tone3
💂🏾‍♂️ man_guard_tone4
💂🏿‍♂️ man_guard_tone5
💂‍♀️ woman_guard guardswoman female-guard
💂🏻‍♀️ woman_guard_tone1
💂🏼‍♀️ woman_guard_tone2
💂🏽‍♀️ woman_guard_tone3
💂🏾‍♀️ woman_guard_tone4
💂🏿‍♀️ woman_guard_tone5
🥷 ninja
🥷🏻 ninja_tone1
🥷🏼 ninja_tone2
🥷🏽 ninja_tone3
🥷🏾 ninja_tone4
🥷🏿 ninja_tone5
👷 construction_worker
👷🏻 construction_worker_tone1
👷🏼 construction_worker_tone2
👷🏽 construction_worker_tone3
👷🏾 construction_worker_tone4
👷🏿 construction_worker_tone5
👷‍♂️ man_construction_worker construction_worker_man male-construction-worker
👷🏻‍♂️ man_construction_worker_tone1
👷🏼‍♂️ man_construction_worker_tone2
👷🏽‍♂️ man_construction_worker_tone3
👷🏾‍♂️ man_construction_worker_tone4
👷🏿‍♂️ man_construction_worker_tone5
👷‍♀️ woman_construction_worker construction_worker_woman female-construction-worker
👷🏻‍♀️ woman_construction_worker_tone1
👷🏼‍♀️ woman_construction_worker_tone2
👷🏽‍♀️ woman_construction_worker_tone3
👷🏾‍♀️ woman_construction_worker_tone4
👷🏿‍♀️ woman_construction_worker_tone5
🫅 person_with_crown royalty
🫅🏻 person_with_crown_tone1
🫅🏼 person_with_crown_tone2
🫅🏽 person_with_crown_tone3
🫅🏾 person_with_crown_tone4
🫅🏿 person_with_crown_tone5
🤴 prince
🤴🏻 prince_tone1
🤴🏼 prince_tone2
🤴🏽 prince_tone3
🤴🏾 prince_tone4
🤴🏿 prince_tone5
👸 princess
👸🏻 princess_tone1
👸🏼 princess_tone2
👸🏽 princess_tone3
👸🏾 princess_tone4
👸🏿 princess_tone5
👳 person_wearing_turban person_with_turban
👳🏻 person_wearing_turban_tone1
👳🏼 person_wearing_turban_tone2
👳🏽 person_wearing_turban_tone3
👳🏾 person_wearing_turban_tone4
👳🏿 person_wearing_turban_tone5
👳‍♂️ man_wearing_turban man_with_turban man-wearing-turban
👳🏻‍♂️ man_wearing_turban_tone1
👳🏼‍♂️ man_wearing_turban_tone2
👳🏽‍♂️ man_wearing_turban_tone3
👳🏾‍♂️ man_wearing_turban_tone4
👳🏿‍♂️ man_wearing_turban_tone5
👳‍♀️ woman_wearing_turban woman_with_turban woman-wearing-turban
👳🏻‍♀️ woman_wearing_turban_tone1
👳🏼‍♀️ woman_wearing_turban_tone2
👳🏽‍♀️ woman_wearing_turban_tone3
👳🏾‍♀️ woman_wearing_turban_tone4
👳🏿‍♀️ woman_wearing_turban_tone5
👲 man_with_chinese_cap man_with_gua_pi_mao person_with_skullcap
👲🏻 man_with_chinese_cap_tone1
👲🏼 man_with_chinese_cap_tone2
👲🏽 man_with_chinese_cap_tone3
👲🏾 man_with_chinese_cap_tone4
👲🏿 man_with_chinese_cap_tone5
🧕 woman_with_headscarf person_with_headscarf
🧕🏻 woman_with_headscarf_tone1
🧕🏼 woman_with_headscarf_tone2
🧕🏽 woman_with_headscarf_tone3
🧕🏾 woman_with_headscarf_tone4
🧕🏿 woman_with_headscarf_tone5
🤵 person_in_tuxedo
🤵🏻 person_in_tuxedo_tone1
🤵🏼 person_in_tuxedo_tone2
🤵🏽 person_in_tuxedo_tone3
🤵🏾 person_in_tuxedo_tone4
🤵🏿 person_in_tuxedo_tone5
🤵‍♂️ man_in_tuxedo
🤵🏻‍♂️ man_in_tuxedo_tone1
🤵🏼‍♂️ man_in_tuxedo_tone2
🤵🏽‍♂️ man_in_tuxedo_tone3
🤵🏾‍♂️ man_in_tuxedo_tone4
🤵🏿‍♂️ man_in_tuxedo_tone5
🤵‍♀️ woman_in_tuxedo
🤵🏻‍♀️ woman_in_tuxedo_tone1
🤵🏼‍♀️ woman_in_tuxedo_tone2
🤵🏽‍♀️ woman_in_tuxedo_tone3
🤵🏾‍♀️ woman_in_tuxedo_tone4
🤵🏿‍♀️ woman_in_tuxedo_tone5
👰 person_with_veil
👰🏻 person_with_veil_tone1
👰🏼 person_with_veil_tone2
👰🏽 person_with_veil_tone3
👰🏾 person_with_veil_tone4
👰🏿 person_with_veil_tone5
👰‍♂️ man_with_veil
👰🏻‍♂️ man_with_veil_tone1
👰🏼‍♂️ man_with_veil_tone2
👰🏽‍♂️ man_with_veil_tone3
👰🏾‍♂️ man_with_veil_tone4
👰🏿‍♂️ man_with_veil_tone5
👰‍♀️ woman_with_veil bride_with_veil
👰🏻‍♀️ woman_with_veil_tone1
👰🏼‍♀️ woman_with_veil_tone2
👰🏽‍♀️ woman_with_veil_tone3
👰🏾‍♀️ woman_with_veil_tone4
👰🏿‍♀️ woman_with_veil_tone5
🤰 pregnant_woman expecting_woman
🤰🏻 pregnant_woman_tone1
🤰🏼 pregnant_woman_tone2
🤰🏽 pregnant_woman_tone3
🤰🏾 pregnant_woman_tone4
🤰🏿 pregnant_woman_tone5
🫃 pregnant_man
🫃🏻 pregnant_man_tone1
🫃🏼 pregnant_man_tone2
🫃🏽 pregnant_man_tone3
🫃🏾 pregnant_man_tone4
🫃🏿 pregnant_man_tone5
🫄 pregnant_person
🫄🏻 pregnant_person_tone1
🫄🏼 pregnant_person_tone2
🫄🏽 pregnant_person_tone3
🫄🏾 pregnant_person_tone4
🫄🏿 pregnant_person_tone5
🤱 breast_feeding breast-feeding
🤱🏻 breast_feeding_tone1
🤱🏼 breast_feeding_tone2
🤱🏽 breast_feeding_tone3
🤱🏾 breast_feeding_tone4
🤱🏿 breast_feeding_tone5
👩‍🍼 woman_feeding_baby
👩🏻‍🍼 woman_feeding_baby_tone1
👩🏼‍🍼 woman_feeding_baby_tone2
👩🏽‍🍼 woman_feeding_baby_tone3
👩🏾‍🍼 woman_feeding_baby_tone4
👩🏿‍🍼 woman_feeding_baby_tone5
👨‍🍼 man_feeding_baby
👨🏻‍🍼 man_feeding_baby_tone1
👨🏼‍🍼 man_feeding_baby_tone2
👨🏽‍🍼 man_feeding_baby_tone3
👨🏾‍🍼 man_feeding_baby_tone4
👨🏿‍🍼 man_feeding_baby_tone5
🧑‍🍼 person_feeding_baby
🧑🏻‍🍼 person_feeding_baby_tone1
🧑🏼‍🍼 person_feeding_baby_tone2
🧑🏽‍🍼 person_feeding_baby_tone3
🧑🏾‍🍼 person_feeding_baby_tone4
🧑🏿‍🍼 person_feeding_baby_tone5
👼 angel baby_angel
👼🏻 angel_tone1
👼🏼 angel_tone2
👼🏽 angel_tone3
👼🏾 angel_tone4
👼🏿 angel_tone5
🎅 santa santa_claus
🎅🏻 santa_tone1
🎅🏼 santa_tone2
🎅🏽 santa_tone3
🎅🏾 santa_tone4
🎅🏿 santa_tone5
🤶 mrs_claus mother_christmas
🤶🏻 mrs_claus_tone1
🤶🏼 mrs_claus_tone2
🤶🏽 mrs_claus_tone3
🤶🏾 mrs_claus_tone4
🤶🏿 mrs_claus_tone5
🧑‍🎄 mx_claus
🧑🏻‍🎄 mx_claus_tone1
🧑🏼‍🎄 mx_claus_tone2
🧑🏽‍🎄 mx_claus_tone3
🧑🏾‍🎄 mx_claus_tone4
🧑🏿‍🎄 mx_claus_tone5
🦸 superhero
🦸🏻 superhero_tone1
🦸🏼 superhero_tone2
🦸🏽 superhero_tone3
🦸🏾 superhero_tone4
🦸🏿 superhero_tone5
🦸‍♂️ man_superhero superhero_man male_superhero
🦸🏻‍♂️ man_superhero_tone1
🦸🏼‍♂️ man_superhero_tone2
🦸🏽‍♂️ man_superhero_tone3
🦸🏾‍♂️ man_superhero_tone4
🦸🏿‍♂️ man_superhero_tone5
🦸‍♀️ woman_superhero superhero_woman female_superhero
🦸🏻‍♀️ woman_superhero_tone1
🦸🏼‍♀️ woman_superhero_tone2
🦸🏽‍♀️ woman_superhero_tone3
🦸🏾‍♀️ woman_superhero_tone4
🦸🏿‍♀️ woman_superhero_tone5
🦹 supervillain
🦹🏻 supervillain_tone1
🦹🏼 supervillain_tone2
🦹🏽 supervillain_tone3
🦹🏾 supervillain_tone4
🦹🏿 supervillain_tone5
🦹‍♂️ man_supervillain supervillain_man male_supervillain
🦹🏻‍♂️ man_supervillain_tone1
🦹🏼‍♂️ man_supervillain_tone2
🦹🏽‍♂️ man_supervillain_tone3
🦹🏾‍♂️ man_supervillain_tone4
🦹🏿‍♂️ man_supervillain_tone5
🦹‍♀️ woman_supervillain supervillain_woman female_supervillain
🦹🏻‍♀️ woman_supervillain_tone1
🦹🏼‍♀️ woman_supervillain_tone2
🦹🏽‍♀️ woman_supervillain_tone3
🦹🏾‍♀️ woman_supervillain_tone4
🦹🏿‍♀️ woman_supervillain_tone5
🧙 mage
🧙🏻 mage_tone1
🧙🏼 mage_tone2
🧙🏽 mage_tone3
🧙🏾 mage_tone4
🧙🏿 mage_tone5
🧙‍♂️ man_mage mage_man male_mage
🧙🏻‍♂️ man_mage_tone1
🧙🏼‍♂️ man_mage_tone2
🧙🏽‍♂️ man_mage_tone3
🧙🏾‍♂️ man_mage_tone4
🧙🏿‍♂️ man_mage_tone5
🧙‍♀️ woman_mage mage_woman female_mage
🧙🏻‍♀️ woman_mage_tone1
🧙🏼‍♀️ woman_mage_tone2
🧙🏽‍♀️ woman_mage_tone3
🧙🏾‍♀️ woman_mage_tone4
🧙🏿‍♀️ woman_mage_tone5
🧚 fairy
🧚🏻 fairy_tone1
🧚🏼 fairy_tone2
🧚🏽 fairy_tone3
🧚🏾 fairy_tone4
🧚🏿 fairy_tone5
🧚‍♂️ man_fairy fairy_man male_fairy
🧚🏻‍♂️ man_fairy_tone1
🧚🏼‍♂️ man_fairy_tone2
🧚🏽‍♂️ man_fairy_tone3
🧚🏾‍♂️ man_fairy_tone4
🧚🏿‍♂️ man_fairy_tone5
🧚‍♀️ woman_fairy fairy_woman female_fairy
🧚🏻‍♀️ woman_fairy_tone1
🧚🏼‍♀️ woman_fairy_tone2
🧚🏽‍♀️ woman_fairy_tone3
🧚🏾‍♀️ woman_fairy_tone4
🧚🏿‍♀️ woman_fairy_tone5
🧛 vampire
🧛🏻 vampire_tone1
🧛🏼 vampire_tone2
🧛🏽 vampire_tone3
🧛🏾 vampire_tone4
🧛🏿 vampire_tone5
🧛‍♂️ man_vampire vampire_man male_vampire
🧛🏻‍♂️ man_vampire_tone1
🧛🏼‍♂️ man_vampire_tone2
🧛🏽‍♂️ man_vampire_tone3
🧛🏾‍♂️ man_vampire_tone4
🧛🏿‍♂️ man_vampire_tone5
🧛‍♀️ woman_vampire vampire_woman female_vampire
🧛🏻‍♀️ woman_vampire_tone1
🧛🏼‍♀️ woman_vampire_tone2
🧛🏽‍♀️ woman_vampire_tone3
🧛🏾‍♀️ woman_vampire_tone4
🧛🏿‍♀️ woman_vampire_tone5
🧜 merperson
🧜🏻 merperson_tone1
🧜🏼 merperson_tone2
🧜🏽 merperson_tone3
🧜🏾 merperson_tone4
🧜🏿 merperson_tone5
🧜‍♂️ merman
🧜🏻‍♂️ merman_tone1
🧜🏼‍♂️ merman_tone2
🧜🏽‍♂️ merman_tone3
🧜🏾‍♂️ merman_tone4
🧜🏿‍♂️ merman_tone5
🧜‍♀️ mermaid
🧜🏻‍♀️ mermaid_tone1
🧜🏼‍♀️ mermaid_tone2
🧜🏽‍♀️ mermaid_tone3
🧜🏾‍♀️ mermaid_tone4
🧜🏿‍♀️ mermaid_tone5
🧝 elf
🧝🏻 elf_tone1
🧝🏼 elf_tone2
🧝🏽 elf_tone3
🧝🏾 elf_tone4
🧝🏿 elf_tone5
🧝‍♂️ man_elf elf_man male_elf
🧝🏻‍♂️ man_elf_tone1
🧝🏼‍♂️ man_elf_tone2
🧝🏽‍♂️ man_elf_tone3
🧝🏾‍♂️ man_elf_tone4
🧝🏿‍♂️ man_elf_tone5
🧝‍♀️ woman_elf elf_woman female_elf
🧝🏻‍♀️ woman_elf_tone1
🧝🏼‍♀️ woman_elf_tone2
🧝🏽‍♀️ woman_elf_tone3
🧝🏾‍♀️ woman_elf_tone4
🧝🏿‍♀️ woman_elf_tone5
🧞 genie
🧞‍♂️ man_genie genie_man male_genie
🧞‍♀️ woman_genie genie_woman female_genie
🧟 zombie
🧟‍♂️ man_zombie zombie_man male_zombie
🧟‍♀️ woman_zombie zombie_woman female_zombie
🧌 troll
🫈 hairy_creature
💆 person_getting_massage massage
💆🏻 person_getting_massage_tone1
💆🏼 person_getting_massage_tone2
💆🏽 person_getting_massage_tone3
💆🏾 person_getting_massage_tone4
💆🏿 person_getting_massage_tone5
💆‍♂️ man_getting_face_massage massage_man man-getting-massage man_getting_massage
💆🏻‍♂️ man_getting_face_massage_tone1
💆🏼‍♂️ man_getting_face_massage_tone2
💆🏽‍♂️ man_getting_face_massage_tone3
💆🏾‍♂️ man_getting_face_massage_tone4
💆🏿‍♂️ man_getting_face_massage_tone5
💆‍♀️ woman_getting_face_massage massage_woman woman-getting-massage woman_getting_massage
💆🏻‍♀️ woman_getting_face_massage_tone1
💆🏼‍♀️ woman_getting_face_massage_tone2
💆🏽‍♀️ woman_getting_face_massage_tone3
💆🏾‍♀️ woman_getting_face_massage_tone4
💆🏿‍♀️ woman_getting_face_massage_tone5
💇 person_getting_haircut haircut
💇🏻 person_getting_haircut_tone1
💇🏼 person_getting_haircut_tone2
💇🏽 person_getting_haircut_tone3
💇🏾 person_getting_haircut_tone4
💇🏿 person_getting_haircut_tone5
💇‍♂️ man_getting_haircut haircut_man man-getting-haircut
💇🏻‍♂️ man_getting_haircut_tone1
💇🏼‍♂️ man_getting_haircut_tone2
💇🏽‍♂️ man_getting_haircut_tone3
💇🏾‍♂️ man_getting_haircut_tone4
💇🏿‍♂️ man_getting_haircut_tone5
💇‍♀️ woman_getting_haircut haircut_woman woman-getting-haircut
💇🏻‍♀️ woman_getting_haircut_tone1
💇🏼‍♀️ woman_getting_haircut_tone2
💇🏽‍♀️ woman_getting_haircut_tone3
💇🏾‍♀️ woman_getting_haircut_tone4
💇🏿‍♀️ woman_getting_haircut_tone5
🚶 person_walking walking
🚶🏻 person_walking_tone1
🚶🏼 person_walking_tone2
🚶🏽 person_walking_tone3
🚶🏾 person_walking_tone4
🚶🏿 person_walking_tone5
🚶‍♂️ man_walking walking_man man-walking
🚶🏻‍♂️ man_walking_tone1
🚶🏼‍♂️ man_walking_tone2
🚶🏽‍♂️ man_walking_tone3
🚶🏾‍♂️ man_walking_tone4
🚶🏿‍♂️ man_walking_tone5
🚶‍♀️ woman_walking walking_woman woman-walking
🚶🏻‍♀️ woman_walking_tone1
🚶🏼‍♀️ woman_walking_tone2
🚶🏽‍♀️ woman_walking_tone3
🚶🏾‍♀️ woman_walking_tone4
🚶🏿‍♀️ woman_walking_tone5
🚶‍➡️ person_walking_facing_right person_walking_right
🚶🏻‍➡️ person_walking_facing_right_tone1
🚶🏼‍➡️ person_walking_facing_right_tone2
🚶🏽‍➡️ person_walking_facing_right_tone3
🚶🏾‍➡️ person_walking_facing_right_tone4
🚶🏿‍➡️ person_walking_facing_right_tone5
🚶‍♀️‍➡️ woman_walking_facing_right woman_walking_right
🚶🏻‍♀️‍➡️ woman_walking_facing_right_tone1
🚶🏼‍♀️‍➡️ woman_walking_facing_right_tone2
🚶🏽‍♀️‍➡️ woman_walking_facing_right_tone3
🚶🏾‍♀️‍➡️ woman_walking_facing_right_tone4
🚶🏿‍♀️‍➡️ woman_walking_facing_right_tone5
🚶‍♂️‍➡️ man_walking_facing_right man_walking_right
🚶🏻‍♂️‍➡️ man_walking_facing_right_tone1
🚶🏼‍♂️‍➡️ man_walking_facing_right_tone2
🚶🏽‍♂️‍➡️ man_walking_facing_right_tone3
🚶🏾‍♂️‍➡️ man_walking_facing_right_tone4
🚶🏿‍♂️‍➡️ man_walking_facing_right_tone5
🧍 person_standing standing_person standing
🧍🏻 person_standing_tone1
🧍🏼 person_standing_tone2
🧍🏽 person_standing_tone3
🧍🏾 person_standing_tone4
🧍🏿 person_standing_tone5
🧍‍♂️ man_standing standing_man
🧍🏻‍♂️ man_standing_tone1
🧍🏼‍♂️ man_standing_tone2
🧍🏽‍♂️ man_standing_tone3
🧍🏾‍♂️ man_standing_tone4
🧍🏿‍♂️ man_standing_tone5
🧍‍♀️ woman_standing standing_woman
🧍🏻‍♀️ woman_standing_tone1
🧍🏼‍♀️ woman_standing_tone2
🧍🏽‍♀️ woman_standing_tone3
🧍🏾‍♀️ woman_standing_tone4
🧍🏿‍♀️ woman_standing_tone5
🧎 person_kneeling kneeling_person kneeling
🧎🏻 person_kneeling_tone1
🧎🏼 person_kneeling_tone2
🧎🏽 person_kneeling_tone3
🧎🏾 person_kneeling_tone4
🧎🏿 person_kneeling_tone5
🧎‍♂️ man_kneeling kneeling_man
🧎🏻‍♂️ man_kneeling_tone1
🧎🏼‍♂️ man_kneeling_tone2
🧎🏽‍♂️ man_kneeling_tone3
🧎🏾‍♂️ man_kneeling_tone4
🧎🏿‍♂️ man_kneeling_tone5
🧎‍♀️ woman_kneeling kneeling_woman
🧎🏻‍♀️ woman_kneeling_tone1
🧎🏼‍♀️ woman_kneeling_tone2
🧎🏽‍♀️ woman_kneeling_tone3
🧎🏾‍♀️ woman_kneeling_tone4
🧎🏿‍♀️ woman_kneeling_tone5
🧎‍➡️ person_kneeling_facing_right person_kneeling_right
🧎🏻‍➡️ person_kneeling_facing_right_tone1
🧎🏼‍➡️ person_kneeling_facing_right_tone2
🧎🏽‍➡️ person_kneeling_facing_right_tone3
🧎🏾‍➡️ person_kneeling_facing_right_tone4
🧎🏿‍➡️ person_kneeling_facing_right_tone5
🧎‍♀️‍➡️ woman_kneeling_facing_right woman_kneeling_right
🧎🏻‍♀️‍➡️ woman_kneeling_facing_right_tone1
🧎🏼‍♀️‍➡️ woman_kneeling_facing_right_tone2
🧎🏽‍♀️‍➡️ woman_kneeling_facing_right_tone3
🧎🏾‍♀️‍➡️ woman_kneeling_facing_right_tone4
🧎🏿‍♀️‍➡️ woman_kneeling_facing_right_tone5
🧎‍♂️‍➡️ man_kneeling_facing_right man_kneeling_right
🧎🏻‍♂️‍➡️ man_kneeling_facing_right_tone1
🧎🏼‍♂️‍➡️ man_kneeling_facing_right_tone2
🧎🏽‍♂️‍➡️ man_kneeling_facing_right_tone3
🧎🏾‍♂️‍➡️ man_kneeling_facing_right_tone4
🧎🏿‍♂️‍➡️ man_kneeling_facing_right_tone5
🧑‍🦯 person_with_probing_cane person_with_white_cane
🧑🏻‍🦯 person_with_probing_cane_tone1
🧑🏼‍🦯 person_with_probing_cane_tone2
🧑🏽‍🦯 person_with_probing_cane_tone3
🧑🏾‍🦯 person_with_probing_cane_tone4
🧑🏿‍🦯 person_with_probing_cane_tone5
🧑‍🦯‍➡️ person_with_white_cane_facing_right person_with_white_cane_right
🧑🏻‍🦯‍➡️ person_with_white_cane_facing_right_tone1
🧑🏼‍🦯‍➡️ person_with_white_cane_facing_right_tone2
🧑🏽‍🦯‍➡️ person_with_white_cane_facing_right_tone3
🧑🏾‍🦯‍➡️ person_with_white_cane_facing_right_tone4
🧑🏿‍🦯‍➡️ person_with_white_cane_facing_right_tone5
👨‍🦯 man_with_probing_cane man_with_white_cane
👨🏻‍🦯 man_with_probing_cane_tone1
👨🏼‍🦯 man_with_probing_cane_tone2
👨🏽‍🦯 man_with_probing_cane_tone3
👨🏾‍🦯 man_with_probing_cane_tone4
👨🏿‍🦯 man_with_probing_cane_tone5
👨‍🦯‍➡️ man_with_white_cane_facing_right man_with_white_cane_right
👨🏻‍🦯‍➡️ man_with_white_cane_facing_right_tone1
👨🏼‍🦯‍➡️ man_with_white_cane_facing_right_tone2
👨🏽‍🦯‍➡️ man_with_white_cane_facing_right_tone3
👨🏾‍🦯‍➡️ man_with_white_cane_facing_right_tone4
👨🏿‍🦯‍➡️ man_with_white_cane_facing_right_tone5
👩‍🦯 woman_with_probing_cane woman_with_white_cane
👩🏻‍🦯 woman_with_probing_cane_tone1
👩🏼‍🦯 woman_with_probing_cane_tone2
👩🏽‍🦯 woman_with_probing_cane_tone3
👩🏾‍🦯 woman_with_probing_cane_tone4
👩🏿‍🦯 woman_with_probing_cane_tone5
👩‍🦯‍➡️ woman_with_white_cane_facing_right woman_with_white_cane_right
👩🏻‍🦯‍➡️ woman_with_white_cane_facing_right_tone1
👩🏼‍🦯‍➡️ woman_with_white_cane_facing_right_tone2
👩🏽‍🦯‍➡️ woman_with_white_cane_facing_right_tone3
👩🏾‍🦯‍➡️ woman_with_white_cane_facing_right_tone4
👩🏿‍🦯‍➡️ woman_with_white_cane_facing_right_tone5
🧑‍🦼 person_in_motorized_wheelchair
🧑🏻‍🦼 person_in_motorized_wheelchair_tone1
🧑🏼‍🦼 person_in_motorized_wheelchair_tone2
🧑🏽‍🦼 person_in_motorized_wheelchair_tone3
🧑🏾‍🦼 person_in_motorized_wheelchair_tone4
🧑🏿‍🦼 person_in_motorized_wheelchair_tone5
🧑‍🦼‍➡️ person_in_motorized_wheelchair_facing_right person_in_motorized_wheelchair_right
🧑🏻‍🦼‍➡️ person_in_motorized_wheelchair_facing_right_tone1
🧑🏼‍🦼‍➡️ person_in_motorized_wheelchair_facing_right_tone2
🧑🏽‍🦼‍➡️ person_in_motorized_wheelchair_facing_right_tone3
🧑🏾‍🦼‍➡️ person_in_motorized_wheelchair_facing_right_tone4
🧑🏿‍🦼‍➡️ person_in_motorized_wheelchair_facing_right_tone5
👨‍🦼 man_in_motorized_wheelchair
👨🏻‍🦼 man_in_motorized_wheelchair_tone1
👨🏼‍🦼 man_in_motorized_wheelchair_tone2
👨🏽‍🦼 man_in_motorized_wheelchair_tone3
👨🏾‍🦼 man_in_motorized_wheelchair_tone4
👨🏿‍🦼 man_in_motorized_wheelchair_tone5
👨‍🦼‍➡️ man_in_motorized_wheelchair_facing_right man_in_motorized_wheelchair_right
👨🏻‍🦼‍➡️ man_in_motorized_wheelchair_facing_right_tone1
👨🏼‍🦼‍➡️ man_in_motorized_wheelchair_facing_right_tone2
👨🏽‍🦼‍➡️ man_in_motorized_wheelchair_facing_right_tone3
👨🏾‍🦼‍➡️ man_in_motorized_wheelchair_facing_right_tone4
👨🏿‍🦼‍➡️ man_in_motorized_wheelchair_facing_right_tone5
👩‍🦼 woman_in_motorized_wheelchair
👩🏻‍🦼 woman_in_motorized_wheelchair_tone1
👩🏼‍🦼 woman_in_motorized_wheelchair_tone2
👩🏽‍🦼 woman_in_motorized_wheelchair_tone3
👩🏾‍🦼 woman_in_motorized_wheelchair_tone4
👩🏿‍🦼 woman_in_motorized_wheelchair_tone5
👩‍🦼‍➡️ woman_in_motorized_wheelchair_facing_right woman_in_motorized_wheelchair_right
👩🏻‍🦼‍➡️ woman_in_motorized_wheelchair_facing_right_tone1
👩🏼‍🦼‍➡️ woman_in_motorized_wheelchair_facing_right_tone2
👩🏽‍🦼‍➡️ woman_in_motorized_wheelchair_facing_right_tone3
👩🏾‍🦼‍➡️ woman_in_motorized_wheelchair_facing_right_tone4
👩🏿‍🦼‍➡️ woman_in_motorized_wheelchair_facing_right_tone5
🧑‍🦽 person_in_manual_wheelchair
🧑🏻‍🦽 person_in_manual_wheelchair_tone1
🧑🏼‍🦽 person_in_manual_wheelchair_tone2
🧑🏽‍🦽 person_in_manual_wheelchair_tone3
🧑🏾‍🦽 person_in_manual_wheelchair_tone4
🧑🏿‍🦽 person_in_manual_wheelchair_tone5
🧑‍🦽‍➡️ person_in_manual_wheelchair_facing_right person_in_manual_wheelchair_right
🧑🏻‍🦽‍➡️ person_in_manual_wheelchair_facing_right_tone1
🧑🏼‍🦽‍➡️ person_in_manual_wheelchair_facing_right_tone2
🧑🏽‍🦽‍➡️ person_in_manual_wheelchair_facing_right_tone3
🧑🏾‍🦽‍➡️ person_in_manual_wheelchair_facing_right_tone4
🧑🏿‍🦽‍➡️ person_in_manual_wheelchair_facing_right_tone5
👨‍🦽 man_in_manual_wheelchair
👨🏻‍🦽 man_in_manual_wheelchair_tone1
👨🏼‍🦽 man_in_manual_wheelchair_tone2
👨🏽‍🦽 man_in_manual_wheelchair_tone3
👨🏾‍🦽 man_in_manual_wheelchair_tone4
👨🏿‍🦽 man_in_manual_wheelchair_tone5
👨‍🦽‍➡️ man_in_manual_wheelchair_facing_right man_in_manual_wheelchair_right
👨🏻‍🦽‍➡️ man_in_manual_wheelchair_facing_right_tone1
👨🏼‍🦽‍➡️ man_in_manual_wheelchair_facing_right_tone2
👨🏽‍🦽‍➡️ man_in_manual_wheelchair_facing_right_tone3
👨🏾‍🦽‍➡️ man_in_manual_wheelchair_facing_right_tone4
👨🏿‍🦽‍➡️ man_in_manual_wheelchair_facing_right_tone5
👩‍🦽 woman_in_manual_wheelchair
👩🏻‍🦽 woman_in_manual_wheelchair_tone1
👩🏼‍🦽 woman_in_manual_wheelchair_tone2
👩🏽‍🦽 woman_in_manual_wheelchair_tone3
👩🏾‍🦽 woman_in_manual_wheelchair_tone4
👩🏿‍🦽 woman_in_manual_wheelchair_tone5
👩‍🦽‍➡️ woman_in_manual_wheelchair_facing_right woman_in_manual_wheelchair_right
👩🏻‍🦽‍➡️ woman_in_manual_wheelchair_facing_right_tone1
👩🏼‍🦽‍➡️ woman_in_manual_wheelchair_facing_right_tone2
👩🏽‍🦽‍➡️ woman_in_manual_wheelchair_facing_right_tone3
👩🏾‍🦽‍➡️ woman_in_manual_wheelchair_facing_right_tone4
👩🏿‍🦽‍➡️ woman_in_manual_wheelchair_facing_right_tone5
🏃 person_running runner running
🏃🏻 person_running_tone1
🏃🏼 person_running_tone2
🏃🏽 person_running_tone3
🏃🏾 person_running_tone4
🏃🏿 person_running_tone5
🏃‍♂️ man_running running_man man-running
🏃🏻‍♂️ man_running_tone1
🏃🏼‍♂️ man_running_tone2
🏃🏽‍♂️ man_running_tone3
🏃🏾‍♂️ man_running_tone4
🏃🏿‍♂️ man_running_tone5
🏃‍♀️ woman_running running_woman woman-running
🏃🏻‍♀️ woman_running_tone1
🏃🏼‍♀️ woman_running_tone2
🏃🏽‍♀️ woman_running_tone3
🏃🏾‍♀️ woman_running_tone4
🏃🏿‍♀️ woman_running_tone5
🏃‍➡️ person_running_facing_right person_running_right
🏃🏻‍➡️ person_running_facing_right_tone1
🏃🏼‍➡️ person_running_facing_right_tone2
🏃🏽‍➡️ person_running_facing_right_tone3
🏃🏾‍➡️ person_running_facing_right_tone4
🏃🏿‍➡️ person_running_facing_right_tone5
🏃‍♀️‍➡️ woman_running_facing_right woman_running_right
🏃🏻‍♀️‍➡️ woman_running_facing_right_tone1
🏃🏼‍♀️‍➡️ woman_running_facing_right_tone2
🏃🏽‍♀️‍➡️ woman_running_facing_right_tone3
🏃🏾‍♀️‍➡️ woman_running_facing_right_tone4
🏃🏿‍♀️‍➡️ woman_running_facing_right_tone5
🏃‍♂️‍➡️ man_running_facing_right man_running_right
🏃🏻‍♂️‍➡️ man_running_facing_right_tone1
🏃🏼‍♂️‍➡️ man_running_facing_right_tone2
🏃🏽‍♂️‍➡️ man_running_facing_right_tone3
🏃🏾‍♂️‍➡️ man_running_facing_right_tone4
🏃🏿‍♂️‍➡️ man_running_facing_right_tone5
🧑‍🩰 ballet_dancer
🧑🏻‍🩰 ballet_dancer_tone1
🧑🏼‍🩰 ballet_dancer_tone2
🧑🏽‍🩰 ballet_dancer_tone3
🧑🏾‍🩰 ballet_dancer_tone4
🧑🏿‍🩰 ballet_dancer_tone5
💃 dancer woman_dancing
💃🏻 dancer_tone1
💃🏼 dancer_tone2
💃🏽 dancer_tone3
💃🏾 dancer_tone4
💃🏿 dancer_tone5
🕺 man_dancing male_dancer
🕺🏻 man_dancing_tone1
🕺🏼 man_dancing_tone2
🕺🏽 man_dancing_tone3
🕺🏾 man_dancing_tone4
🕺🏿 man_dancing_tone5
🕴️ levitate business_suit_levitating man_in_business_suit_levitating levitating person_in_suit_levitating
🕴🏻 levitate_tone1
🕴🏼 levitate_tone2
🕴🏽 levitate_tone3
🕴🏾 levitate_tone4
🕴🏿 levitate_tone5
👯 people_with_bunny_ears_partying dancers people_with_bunny_ears
👯🏻 people_with_bunny_ears_tone1
👯🏼 people_with_bunny_ears_tone2
👯🏽 people_with_bunny_ears_tone3
👯🏾 people_with_bunny_ears_tone4
👯🏿 people_with_bunny_ears_tone5
👯‍♂️ men_with_bunny_ears_partying dancing_men men-with-bunny-ears-partying man-with-bunny-ears-partying men_with_bunny_ears
👯🏻‍♂️ men_with_bunny_ears_tone1
👯🏼‍♂️ men_with_bunny_ears_tone2
👯🏽‍♂️ men_with_bunny_ears_tone3
👯🏾‍♂️ men_with_bunny_ears_tone4
👯🏿‍♂️ men_with_bunny_ears_tone5
👯‍♀️ women_with_bunny_ears_partying dancing_women women-with-bunny-ears-partying woman-with-bunny-ears-partying women_with_bunny_ears
👯🏻‍♀️ women_with_bunny_ears_tone1
👯🏼‍♀️ women_with_bunny_ears_tone2
👯🏽‍♀️ women_with_bunny_ears_tone3
👯🏾‍♀️ women_with_bunny_ears_tone4
👯🏿‍♀️ women_with_bunny_ears_tone5
🧑🏻‍🐰‍🧑🏼 people_with_bunny_ears_tone1_tone2
🧑🏻‍🐰‍🧑🏽 people_with_bunny_ears_tone1_tone3
🧑🏻‍🐰‍🧑🏾 people_with_bunny_ears_tone1_tone4
🧑🏻‍🐰‍🧑🏿 people_with_bunny_ears_tone1_tone5
🧑🏼‍🐰‍🧑🏻 people_with_bunny_ears_tone2_tone1
🧑🏼‍🐰‍🧑🏽 people_with_bunny_ears_tone2_tone3
🧑🏼‍🐰‍🧑🏾 people_with_bunny_ears_tone2_tone4
🧑🏼‍🐰‍🧑🏿 people_with_bunny_ears_tone2_tone5
🧑🏽‍🐰‍🧑🏻 people_with_bunny_ears_tone3_tone1
🧑🏽‍🐰‍🧑🏼 people_with_bunny_ears_tone3_tone2
🧑🏽‍🐰‍🧑🏾 people_with_bunny_ears_tone3_tone4
🧑🏽‍🐰‍🧑🏿 people_with_bunny_ears_tone3_tone5
🧑🏾‍🐰‍🧑🏻 people_with_bunny_ears_tone4_tone1
🧑🏾‍🐰‍🧑🏼 people_with_bunny_ears_tone4_tone2
🧑🏾‍🐰‍🧑🏽 people_with_bunny_ears_tone4_tone3
🧑🏾‍🐰‍🧑🏿 people_with_bunny_ears_tone4_tone5
🧑🏿‍🐰‍🧑🏻 people_with_bunny_ears_tone5_tone1
🧑🏿‍🐰‍🧑🏼 people_with_bunny_ears_tone5_tone2
🧑🏿‍🐰‍🧑🏽 people_with_bunny_ears_tone5_tone3
🧑🏿‍🐰‍🧑🏾 people_with_bunny_ears_tone5_tone4
👨🏻‍🐰‍👨🏼 men_with_bunny_ears_tone1_tone2
👨🏻‍🐰‍👨🏽 men_with_bunny_ears_tone1_tone3
👨🏻‍🐰‍👨🏾 men_with_bunny_ears_tone1_tone4
👨🏻‍🐰‍👨🏿 men_with_bunny_ears_tone1_tone5
👨🏼‍🐰‍👨🏻 men_with_bunny_ears_tone2_tone1
👨🏼‍🐰‍👨🏽 men_with_bunny_ears_tone2_tone3
👨🏼‍🐰‍👨🏾 men_with_bunny_ears_tone2_tone4
👨🏼‍🐰‍👨🏿 men_with_bunny_ears_tone2_tone5
👨🏽‍🐰‍👨🏻 men_with_bunny_ears_tone3_tone1
👨🏽‍🐰‍👨🏼 men_with_bunny_ears_tone3_tone2
👨🏽‍🐰‍👨🏾 men_with_bunny_ears_tone3_tone4
👨🏽‍🐰‍👨🏿 men_with_bunny_ears_tone3_tone5
👨🏾‍🐰‍👨🏻 men_with_bunny_ears_tone4_tone1
👨🏾‍🐰‍👨🏼 men_with_bunny_ears_tone4_tone2
👨🏾‍🐰‍👨🏽 men_with_bunny_ears_tone4_tone3
👨🏾‍🐰‍👨🏿 men_with_bunny_ears_tone4_tone5
👨🏿‍🐰‍👨🏻 men_with_bunny_ears_tone5_tone1
👨🏿‍🐰‍👨🏼 men_with_bunny_ears_tone5_tone2
👨🏿‍🐰‍👨🏽 men_with_bunny_ears_tone5_tone3
👨🏿‍🐰‍👨🏾 men_with_bunny_ears_tone5_tone4
👩🏻‍🐰‍👩🏼 women_with_bunny_ears_tone1_tone2
👩🏻‍🐰‍👩🏽 women_with_bunny_ears_tone1_tone3
👩🏻‍🐰‍👩🏾 women_with_bunny_ears_tone1_tone4
👩🏻‍🐰‍👩🏿 women_with_bunny_ears_tone1_tone5
👩🏼‍🐰‍👩🏻 women_with_bunny_ears_tone2_tone1
👩🏼‍🐰‍👩🏽 women_with_bunny_ears_tone2_tone3
👩🏼‍🐰‍👩🏾 women_with_bunny_ears_tone2_tone4
👩🏼‍🐰‍👩🏿 women_with_bunny_ears_tone2_tone5
👩🏽‍🐰‍👩🏻 women_with_bunny_ears_tone3_tone1
👩🏽‍🐰‍👩🏼 women_with_bunny_ears_tone3_tone2
👩🏽‍🐰‍👩🏾 women_with_bunny_ears_tone3_tone4
👩🏽‍🐰‍👩🏿 women_with_bunny_ears_tone3_tone5
👩🏾‍🐰‍👩🏻 women_with_bunny_ears_tone4_tone1
👩🏾‍🐰‍👩🏼 women_with_bunny_ears_tone4_tone2
👩🏾‍🐰‍👩🏽 women_with_bunny_ears_tone4_tone3
👩🏾‍🐰‍👩🏿 women_with_bunny_ears_tone4_tone5
👩🏿‍🐰‍👩🏻 women_with_bunny_ears_tone5_tone1
👩🏿‍🐰‍👩🏼 women_with_bunny_ears_tone5_tone2
👩🏿‍🐰‍👩🏽 women_with_bunny_ears_tone5_tone3
👩🏿‍🐰‍👩🏾 women_with_bunny_ears_tone5_tone4
🧖 person_in_steamy_room sauna_person
🧖🏻 person_in_steamy_room_tone1
🧖🏼 person_in_steamy_room_tone2
🧖🏽 person_in_steamy_room_tone3
🧖🏾 person_in_steamy_room_tone4
🧖🏿 person_in_steamy_room_tone5
🧖‍♂️ man_in_steamy_room sauna_man
🧖🏻‍♂️ man_in_steamy_room_tone1
🧖🏼‍♂️ man_in_steamy_room_tone2
🧖🏽‍♂️ man_in_steamy_room_tone3
🧖🏾‍♂️ man_in_steamy_room_tone4
🧖🏿‍♂️ man_in_steamy_room_tone5
🧖‍♀️ woman_in_steamy_room sauna_woman
🧖🏻‍♀️ woman_in_steamy_room_tone1
🧖🏼‍♀️ woman_in_steamy_room_tone2
🧖🏽‍♀️ woman_in_steamy_room_tone3
🧖🏾‍♀️ woman_in_steamy_room_tone4
🧖🏿‍♀️ woman_in_steamy_room_tone5
🧗 person_climbing climbing
🧗🏻 person_climbing_tone1
🧗🏼 person_climbing_tone2
🧗🏽 person_climbing_tone3
🧗🏾 person_climbing_tone4
🧗🏿 person_climbing_tone5
🧗‍♂️ man_climbing climbing_man
🧗🏻‍♂️ man_climbing_tone1
🧗🏼‍♂️ man_climbing_tone2
🧗🏽‍♂️ man_climbing_tone3
🧗🏾‍♂️ man_climbing_tone4
🧗🏿‍♂️ man_climbing_tone5
🧗‍♀️ woman_climbing climbing_woman
🧗🏻‍♀️ woman_climbing_tone1
🧗🏼‍♀️ woman_climbing_tone2
🧗🏽‍♀️ woman_climbing_tone3
🧗🏾‍♀️ woman_climbing_tone4
🧗🏿‍♀️ woman_climbing_tone5
🤺 person_fencing fencer fencing
🏇 horse_racing
🏇🏻 horse_racing_tone1
🏇🏼 horse_racing_tone2
🏇🏽 horse_racing_tone3
🏇🏾 horse_racing_tone4
🏇🏿 horse_racing_tone5
⛷️ skier person_skiing skiing
🏂 snowboarder person_snowboarding snowboarding
🏂🏻 snowboarder_tone1
🏂🏼 snowboarder_tone2
🏂🏽 snowboarder_tone3
🏂🏾 snowboarder_tone4
🏂🏿 snowboarder_tone5
🏌️ person_golfing golfing golfer
🏌🏻 person_golfing_tone1
🏌🏼 person_golfing_tone2
🏌🏽 person_golfing_tone3
🏌🏾 person_golfing_tone4
🏌🏿 person_golfing_tone5
🏌️‍♂️ man_golfing golfing_man man-golfing
🏌🏻‍♂️ man_golfing_tone1
🏌🏼‍♂️ man_golfing_tone2
🏌🏽‍♂️ man_golfing_tone3
🏌🏾‍♂️ man_golfing_tone4
🏌🏿‍♂️ man_golfing_tone5
🏌️‍♀️ woman_golfing golfing_woman woman-golfing
🏌🏻‍♀️ woman_golfing_tone1
🏌🏼‍♀️ woman_golfing_tone2
🏌🏽‍♀️ woman_golfing_tone3
🏌🏾‍♀️ woman_golfing_tone4
🏌🏿‍♀️ woman_golfing_tone5
🏄 person_surfing surfer surfing
🏄🏻 person_surfing_tone1
🏄🏼 person_surfing_tone2
🏄🏽 person_surfing_tone3
🏄🏾 person_surfing_tone4
🏄🏿 person_surfing_tone5
🏄‍♂️ man_surfing surfing_man man-surfing
🏄🏻‍♂️ man_surfing_tone1
🏄🏼‍♂️ man_surfing_tone2
🏄🏽‍♂️ man_surfing_tone3
🏄🏾‍♂️ man_surfing_tone4
🏄🏿‍♂️ man_surfing_tone5
🏄‍♀️ woman_surfing surfing_woman woman-surfing
🏄🏻‍♀️ woman_surfing_tone1
🏄🏼‍♀️ woman_surfing_tone2
🏄🏽‍♀️ woman_surfing_tone3
🏄🏾‍♀️ woman_surfing_tone4
🏄🏿‍♀️ woman_surfing_tone5
🚣 person_rowing_boat rowboat
🚣🏻 person_rowing_boat_tone1
🚣🏼 person_rowing_boat_tone2
🚣🏽 person_rowing_boat_tone3
🚣🏾 person_rowing_boat_tone4
🚣🏿 person_rowing_boat_tone5
🚣‍♂️ man_rowing_boat rowing_man man-rowing-boat
🚣🏻‍♂️ man_rowing_boat_tone1
🚣🏼‍♂️ man_rowing_boat_tone2
🚣🏽‍♂️ man_rowing_boat_tone3
🚣🏾‍♂️ man_rowing_boat_tone4
🚣🏿‍♂️ man_rowing_boat_tone5
🚣‍♀️ woman_rowing_boat rowing_woman woman-rowing-boat
🚣🏻‍♀️ woman_rowing_boat_tone1
🚣🏼‍♀️ woman_rowing_boat_tone2
🚣🏽‍♀️ woman_rowing_boat_tone3
🚣🏾‍♀️ woman_rowing_boat_tone4
🚣🏿‍♀️ woman_rowing_boat_tone5
🏊 person_swimming swimmer swimming
🏊🏻 person_swimming_tone1
🏊🏼 person_swimming_tone2
🏊🏽 person_swimming_tone3
🏊🏾 person_swimming_tone4
🏊🏿 person_swimming_tone5
🏊‍♂️ man_swimming swimming_man man-swimming
🏊🏻‍♂️ man_swimming_tone1
🏊🏼‍♂️ man_swimming_tone2
🏊🏽‍♂️ man_swimming_tone3
🏊🏾‍♂️ man_swimming_tone4
🏊🏿‍♂️ man_swimming_tone5
🏊‍♀️ woman_swimming swimming_woman woman-swimming
🏊🏻‍♀️ woman_swimming_tone1
🏊🏼‍♀️ woman_swimming_tone2
🏊🏽‍♀️ woman_swimming_tone3
🏊🏾‍♀️ woman_swimming_tone4
🏊🏿‍♀️ woman_swimming_tone5
⛹️ person_bouncing_ball bouncing_ball_person basketball_player person_with_ball
⛹🏻 person_bouncing_ball_tone1
⛹🏼 person_bouncing_ball_tone2
⛹🏽 person_bouncing_ball_tone3
⛹🏾 person_bouncing_ball_tone4
⛹🏿 person_bouncing_ball_tone5
⛹️‍♂️ man_bouncing_ball basketball_man bouncing_ball_man man-bouncing-ball
⛹🏻‍♂️ man_bouncing_ball_tone1
⛹🏼‍♂️ man_bouncing_ball_tone2
⛹🏽‍♂️ man_bouncing_ball_tone3
⛹🏾‍♂️ man_bouncing_ball_tone4
⛹🏿‍♂️ man_bouncing_ball_tone5
⛹️‍♀️ woman_bouncing_ball basketball_woman bouncing_ball_woman woman-bouncing-ball
⛹🏻‍♀️ woman_bouncing_ball_tone1
⛹🏼‍♀️ woman_bouncing_ball_tone2
⛹🏽‍♀️ woman_bouncing_ball_tone3
⛹🏾‍♀️ woman_bouncing_ball_tone4
⛹🏿‍♀️ woman_bouncing_ball_tone5
🏋️ person_lifting_weights weight_lifting lifter weight_lifter
🏋🏻 person_lifting_weights_tone1
🏋🏼 person_lifting_weights_tone2
🏋🏽 person_lifting_weights_tone3
🏋🏾 person_lifting_weights_tone4
🏋🏿 person_lifting_weights_tone5
🏋️‍♂️ man_lifting_weights weight_lifting_man man-lifting-weights
🏋🏻‍♂️ man_lifting_weights_tone1
🏋🏼‍♂️ man_lifting_weights_tone2
🏋🏽‍♂️ man_lifting_weights_tone3
🏋🏾‍♂️ man_lifting_weights_tone4
🏋🏿‍♂️ man_lifting_weights_tone5
🏋️‍♀️ woman_lifting_weights weight_lifting_woman woman-lifting-weights
🏋🏻‍♀️ woman_lifting_weights_tone1
🏋🏼‍♀️ woman_lifting_weights_tone2
🏋🏽‍♀️ woman_lifting_weights_tone3
🏋🏾‍♀️ woman_lifting_weights_tone4
🏋🏿‍♀️ woman_lifting_weights_tone5
🚴 person_biking bicyclist biking
🚴🏻 person_biking_tone1
🚴🏼 person_biking_tone2
🚴🏽 person_biking_tone3
🚴🏾 person_biking_tone4
🚴🏿 person_biking_tone5
🚴‍♂️ man_biking biking_man man-biking
🚴🏻‍♂️ man_biking_tone1
🚴🏼‍♂️ man_biking_tone2
🚴🏽‍♂️ man_biking_tone3
🚴🏾‍♂️ man_biking_tone4
🚴🏿‍♂️ man_biking_tone5
🚴‍♀️ woman_biking biking_woman woman-biking
🚴🏻‍♀️ woman_biking_tone1
🚴🏼‍♀️ woman_biking_tone2
🚴🏽‍♀️ woman_biking_tone3
🚴🏾‍♀️ woman_biking_tone4
🚴🏿‍♀️ woman_biking_tone5
🚵 person_mountain_biking mountain_bicyclist mountain_biking
🚵🏻 person_mountain_biking_tone1
🚵🏼 person_mountain_biking_tone2
🚵🏽 person_mountain_biking_tone3
🚵🏾 person_mountain_biking_tone4
🚵🏿 person_mountain_biking_tone5
🚵‍♂️ man_mountain_biking mountain_biking_man man-mountain-biking
🚵🏻‍♂️ man_mountain_biking_tone1
🚵🏼‍♂️ man_mountain_biking_tone2
🚵🏽‍♂️ man_mountain_biking_tone3
🚵🏾‍♂️ man_mountain_biking_tone4
🚵🏿‍♂️ man_mountain_biking_tone5
🚵‍♀️ woman_mountain_biking mountain_biking_woman woman-mountain-biking
🚵🏻‍♀️ woman_mountain_biking_tone1
🚵🏼‍♀️ woman_mountain_biking_tone2
🚵🏽‍♀️ woman_mountain_biking_tone3
🚵🏾‍♀️ woman_mountain_biking_tone4
🚵🏿‍♀️ woman_mountain_biking_tone5
🤸 person_doing_cartwheel cartwheeling cartwheel person_cartwheel person_cartwheeling
🤸🏻 person_doing_cartwheel_tone1
🤸🏼 person_doing_cartwheel_tone2
🤸🏽 person_doing_cartwheel_tone3
🤸🏾 person_doing_cartwheel_tone4
🤸🏿 person_doing_cartwheel_tone5
🤸‍♂️ man_cartwheeling man-cartwheeling
🤸🏻‍♂️ man_cartwheeling_tone1
🤸🏼‍♂️ man_cartwheeling_tone2
🤸🏽‍♂️ man_cartwheeling_tone3
🤸🏾‍♂️ man_cartwheeling_tone4
🤸🏿‍♂️ man_cartwheeling_tone5
🤸‍♀️ woman_cartwheeling woman-cartwheeling
🤸🏻‍♀️ woman_cartwheeling_tone1
🤸🏼‍♀️ woman_cartwheeling_tone2
🤸🏽‍♀️ woman_cartwheeling_tone3
🤸🏾‍♀️ woman_cartwheeling_tone4
🤸🏿‍♀️ woman_cartwheeling_tone5
🤼 people_wrestling wrestling wrestlers
🤼🏻 people_wrestling_tone1
🤼🏼 people_wrestling_tone2
🤼🏽 people_wrestling_tone3
🤼🏾 people_wrestling_tone4
🤼🏿 people_wrestling_tone5
🤼‍♂️ men_wrestling man-wrestling
🤼🏻‍♂️ men_wrestling_tone1
🤼🏼‍♂️ men_wrestling_tone2
🤼🏽‍♂️ men_wrestling_tone3
🤼🏾‍♂️ men_wrestling_tone4
🤼🏿‍♂️ men_wrestling_tone5
🤼‍♀️ women_wrestling woman-wrestling
🤼🏻‍♀️ women_wrestling_tone1
🤼🏼‍♀️ women_wrestling_tone2
🤼🏽‍♀️ women_wrestling_tone3
🤼🏾‍♀️ women_wrestling_tone4
🤼🏿‍♀️ women_wrestling_tone5
🧑🏻‍🫯‍🧑🏼 people_wrestling_tone1_tone2
🧑🏻‍🫯‍🧑🏽 people_wrestling_tone1_tone3
🧑🏻‍🫯‍🧑🏾 people_wrestling_tone1_tone4
🧑🏻‍🫯‍🧑🏿 people_wrestling_tone1_tone5
🧑🏼‍🫯‍🧑🏻 people_wrestling_tone2_tone1
🧑🏼‍🫯‍🧑🏽 people_wrestling_tone2_tone3
🧑🏼‍🫯‍🧑🏾 people_wrestling_tone2_tone4
🧑🏼‍🫯‍🧑🏿 people_wrestling_tone2_tone5
🧑🏽‍🫯‍🧑🏻 people_wrestling_tone3_tone1
🧑🏽‍🫯‍🧑🏼 people_wrestling_tone3_tone2
🧑🏽‍🫯‍🧑🏾 people_wrestling_tone3_tone4
🧑🏽‍🫯‍🧑🏿 people_wrestling_tone3_tone5
🧑🏾‍🫯‍🧑🏻 people_wrestling_tone4_tone1
🧑🏾‍🫯‍🧑🏼 people_wrestling_tone4_tone2
🧑🏾‍🫯‍🧑🏽 people_wrestling_tone4_tone3
🧑🏾‍🫯‍🧑🏿 people_wrestling_tone4_tone5
🧑🏿‍🫯‍🧑🏻 people_wrestling_tone5_tone1
🧑🏿‍🫯‍🧑🏼 people_wrestling_tone5_tone2
🧑🏿‍🫯‍🧑🏽 people_wrestling_tone5_tone3
🧑🏿‍🫯‍🧑🏾 people_wrestling_tone5_tone4
👨🏻‍🫯‍👨🏼 men_wrestling_tone1_tone2
👨🏻‍🫯‍👨🏽 men_wrestling_tone1_tone3
👨🏻‍🫯‍👨🏾 men_wrestling_tone1_tone4
👨🏻‍🫯‍👨🏿 men_wrestling_tone1_tone5
👨🏼‍🫯‍👨🏻 men_wrestling_tone2_tone1
👨🏼‍🫯‍👨🏽 men_wrestling_tone2_tone3
👨🏼‍🫯‍👨🏾 men_wrestling_tone2_tone4
👨🏼‍🫯‍👨🏿 men_wrestling_tone2_tone5
👨🏽‍🫯‍👨🏻 men_wrestling_tone3_tone1
👨🏽‍🫯‍👨🏼 men_wrestling_tone3_tone2
👨🏽‍🫯‍👨🏾 men_wrestling_tone3_tone4
👨🏽‍🫯‍👨🏿 men_wrestling_tone3_tone5
👨🏾‍🫯‍👨🏻 men_wrestling_tone4_tone1
👨🏾‍🫯‍👨🏼 men_wrestling_tone4_tone2
👨🏾‍🫯‍👨🏽 men_wrestling_tone4_tone3
👨🏾‍🫯‍👨🏿 men_wrestling_tone4_tone5
👨🏿‍🫯‍👨🏻 men_wrestling_tone5_tone1
👨🏿‍🫯‍👨🏼 men_wrestling_tone5_tone2
👨🏿‍🫯‍👨🏽 men_wrestling_tone5_tone3
👨🏿‍🫯‍👨🏾 men_wrestling_tone5_tone4
👩🏻‍🫯‍👩🏼 women_wrestling_tone1_tone2
👩🏻‍🫯‍👩🏽 women_wrestling_tone1_tone3
👩🏻‍🫯‍👩🏾 women_wrestling_tone1_tone4
👩🏻‍🫯‍👩🏿 women_wrestling_tone1_tone5
👩🏼‍🫯‍👩🏻 women_wrestling_tone2_tone1
👩🏼‍🫯‍👩🏽 women_wrestling_tone2_tone3
👩🏼‍🫯‍👩🏾 women_wrestling_tone2_tone4
👩🏼‍🫯‍👩🏿 women_wrestling_tone2_tone5
👩🏽‍🫯‍👩🏻 women_wrestling_tone3_tone1
👩🏽‍🫯‍👩🏼 women_wrestling_tone3_tone2
👩🏽‍🫯‍👩🏾 women_wrestling_tone3_tone4
👩🏽‍🫯‍👩🏿 women_wrestling_tone3_tone5
👩🏾‍🫯‍👩🏻 women_wrestling_tone4_tone1
👩🏾‍🫯‍👩🏼 women_wrestling_tone4_tone2
👩🏾‍🫯‍👩🏽 women_wrestling_tone4_tone3
👩🏾‍🫯‍👩🏿 women_wrestling_tone4_tone5
👩🏿‍🫯‍👩🏻 women_wrestling_tone5_tone1
👩🏿‍🫯‍👩🏼 women_wrestling_tone5_tone2
👩🏿‍🫯‍👩🏽 women_wrestling_tone5_tone3
👩🏿‍🫯‍👩🏾 women_wrestling_tone5_tone4
🤽 person_playing_water_polo water_polo
🤽🏻 person_playing_water_polo_tone1
🤽🏼 person_playing_water_polo_tone2
🤽🏽 person_playing_water_polo_tone3
🤽🏾 person_playing_water_polo_tone4
🤽🏿 person_playing_water_polo_tone5
🤽‍♂️ man_playing_water_polo man-playing-water-polo
🤽🏻‍♂️ man_playing_water_polo_tone1
🤽🏼‍♂️ man_playing_water_polo_tone2
🤽🏽‍♂️ man_playing_water_polo_tone3
🤽🏾‍♂️ man_playing_water_polo_tone4
🤽🏿‍♂️ man_playing_water_polo_tone5
🤽‍♀️ woman_playing_water_polo woman-playing-water-polo
🤽🏻‍♀️ woman_playing_water_polo_tone1
🤽🏼‍♀️ woman_playing_water_polo_tone2
🤽🏽‍♀️ woman_playing_water_polo_tone3
🤽🏾‍♀️ woman_playing_water_polo_tone4
🤽🏿‍♀️ woman_playing_water_polo_tone5
🤾 person_playing_handball handball_person handball
🤾🏻 person_playing_handball_tone1
🤾🏼 person_playing_handball_tone2
🤾🏽 person_playing_handball_tone3
🤾🏾 person_playing_handball_tone4
🤾🏿 person_playing_handball_tone5
🤾‍♂️ man_playing_handball man-playing-handball
🤾🏻‍♂️ man_playing_handball_tone1
🤾🏼‍♂️ man_playing_handball_tone2
🤾🏽‍♂️ man_playing_handball_tone3
🤾🏾‍♂️ man_playing_handball_tone4
🤾🏿‍♂️ man_playing_handball_tone5
🤾‍♀️ woman_playing_handball woman-playing-handball
🤾🏻‍♀️ woman_playing_handball_tone1
🤾🏼‍♀️ woman_playing_handball_tone2
🤾🏽‍♀️ woman_playing_handball_tone3
🤾🏾‍♀️ woman_playing_handball_tone4
🤾🏿‍♀️ woman_playing_handball_tone5
🤹 person_juggling juggling_person juggling juggler
🤹🏻 person_juggling_tone1
🤹🏼 person_juggling_tone2
🤹🏽 person_juggling_tone3
🤹🏾 person_juggling_tone4
🤹🏿 person_juggling_tone5
🤹‍♂️ man_juggling man-juggling
🤹🏻‍♂️ man_juggling_tone1
🤹🏼‍♂️ man_juggling_tone2
🤹🏽‍♂️ man_juggling_tone3
🤹🏾‍♂️ man_juggling_tone4
🤹🏿‍♂️ man_juggling_tone5
🤹‍♀️ woman_juggling woman-juggling
🤹🏻‍♀️ woman_juggling_tone1
🤹🏼‍♀️ woman_juggling_tone2
🤹🏽‍♀️ woman_juggling_tone3
🤹🏾‍♀️ woman_juggling_tone4
🤹🏿‍♀️ woman_juggling_tone5
🧘 person_in_lotus_position lotus_position
🧘🏻 person_in_lotus_position_tone1
🧘🏼 person_in_lotus_position_tone2
🧘🏽 person_in_lotus_position_tone3
🧘🏾 person_in_lotus_position_tone4
🧘🏿 person_in_lotus_position_tone5
🧘‍♂️ man_in_lotus_position lotus_position_man
🧘🏻‍♂️ man_in_lotus_position_tone1
🧘🏼‍♂️ man_in_lotus_position_tone2
🧘🏽‍♂️ man_in_lotus_position_tone3
🧘🏾‍♂️ man_in_lotus_position_tone4
🧘🏿‍♂️ man_in_lotus_position_tone5
🧘‍♀️ woman_in_lotus_position lotus_position_woman
🧘🏻‍♀️ woman_in_lotus_position_tone1
🧘🏼‍♀️ woman_in_lotus_position_tone2
🧘🏽‍♀️ woman_in_lotus_position_tone3
🧘🏾‍♀️ woman_in_lotus_position_tone4
🧘🏿‍♀️ woman_in_lotus_position_tone5
🛀 bath person_taking_bath
🛀🏻 bath_tone1
🛀🏼 bath_tone2
🛀🏽 bath_tone3
🛀🏾 bath_tone4
🛀🏿 bath_tone5
🛌 sleeping_accommodation sleeping_bed person_in_bed
🛌🏻 person_in_bed_tone1
🛌🏼 person_in_bed_tone2
🛌🏽 person_in_bed_tone3
🛌🏾 person_in_bed_tone4
🛌🏿 person_in_bed_tone5
🧑‍🤝‍🧑 people_holding_hands
🧑🏻‍🤝‍🧑🏻 people_holding_hands_tone1
🧑🏻‍🤝‍🧑🏼 people_holding_hands_tone1_tone2
🧑🏻‍🤝‍🧑🏽 people_holding_hands_tone1_tone3
🧑🏻‍🤝‍🧑🏾 people_holding_hands_tone1_tone4
🧑🏻‍🤝‍🧑🏿 people_holding_hands_tone1_tone5
🧑🏼‍🤝‍🧑🏻 people_holding_hands_tone2_tone1
🧑🏼‍🤝‍🧑🏼 people_holding_hands_tone2
🧑🏼‍🤝‍🧑🏽 people_holding_hands_tone2_tone3
🧑🏼‍🤝‍🧑🏾 people_holding_hands_tone2_tone4
🧑🏼‍🤝‍🧑🏿 people_holding_hands_tone2_tone5
🧑🏽‍🤝‍🧑🏻 people_holding_hands_tone3_tone1
🧑🏽‍🤝‍🧑🏼 people_holding_hands_tone3_tone2
🧑🏽‍🤝‍🧑🏽 people_holding_hands_tone3
🧑🏽‍🤝‍🧑🏾 people_holding_hands_tone3_tone4
🧑🏽‍🤝‍🧑🏿 people_holding_hands_tone3_tone5
🧑🏾‍🤝‍🧑🏻 people_holding_hands_tone4_tone1
🧑🏾‍🤝‍🧑🏼 people_holding_hands_tone4_tone2
🧑🏾‍🤝‍🧑🏽 people_holding_hands_tone4_tone3
🧑🏾‍🤝‍🧑🏾 people_holding_hands_tone4
🧑🏾‍🤝‍🧑🏿 people_holding_hands_tone4_tone5
🧑🏿‍🤝‍🧑🏻 people_holding_hands_tone5_tone1
🧑🏿‍🤝‍🧑🏼 people_holding_hands_tone5_tone2
🧑🏿‍🤝‍🧑🏽 people_holding_hands_tone5_tone3
🧑🏿‍🤝‍🧑🏾 people_holding_hands_tone5_tone4
🧑🏿‍🤝‍🧑🏿 people_holding_hands_tone5
👭 two_women_holding_hands women_holding_hands
👭🏻 women_holding_hands_tone1
👩🏻‍🤝‍👩🏼 women_holding_hands_tone1_tone2
👩🏻‍🤝‍👩🏽 women_holding_hands_tone1_tone3
👩🏻‍🤝‍👩🏾 women_holding_hands_tone1_tone4
👩🏻‍🤝‍👩🏿 women_holding_hands_tone1_tone5
👩🏼‍🤝‍👩🏻 women_holding_hands_tone2_tone1
👭🏼 women_holding_hands_tone2
👩🏼‍🤝‍👩🏽 women_holding_hands_tone2_tone3
👩🏼‍🤝‍👩🏾 women_holding_hands_tone2_tone4
👩🏼‍🤝‍👩🏿 women_holding_hands_tone2_tone5
👩🏽‍🤝‍👩🏻 women_holding_hands_tone3_tone1
👩🏽‍🤝‍👩🏼 women_holding_hands_tone3_tone2
👭🏽 women_holding_hands_tone3
👩🏽‍🤝‍👩🏾 women_holding_hands_tone3_tone4
👩🏽‍🤝‍👩🏿 women_holding_hands_tone3_tone5
👩🏾‍🤝‍👩🏻 women_holding_hands_tone4_tone1
👩🏾‍🤝‍👩🏼 women_holding_hands_tone4_tone2
👩🏾‍🤝‍👩🏽 women_holding_hands_tone4_tone3
👭🏾 women_holding_hands_tone4
👩🏾‍🤝‍👩🏿 women_holding_hands_tone4_tone5
👩🏿‍🤝‍👩🏻 women_holding_hands_tone5_tone1
👩🏿‍🤝‍👩🏼 women_holding_hands_tone5_tone2
👩🏿‍🤝‍👩🏽 women_holding_hands_tone5_tone3
👩🏿‍🤝‍👩🏾 women_holding_hands_tone5_tone4
👭🏿 women_holding_hands_tone5
👫 couple man_and_woman_holding_hands woman_and_man_holding_hands
👫🏻 woman_and_man_holding_hands_tone1
👩🏻‍🤝‍👨🏼 woman_and_man_holding_hands_tone1_tone2
👩🏻‍🤝‍👨🏽 woman_and_man_holding_hands_tone1_tone3
👩🏻‍🤝‍👨🏾 woman_and_man_holding_hands_tone1_tone4
👩🏻‍🤝‍👨🏿 woman_and_man_holding_hands_tone1_tone5
👩🏼‍🤝‍👨🏻 woman_and_man_holding_hands_tone2_tone1
👫🏼 woman_and_man_holding_hands_tone2
👩🏼‍🤝‍👨🏽 woman_and_man_holding_hands_tone2_tone3
👩🏼‍🤝‍👨🏾 woman_and_man_holding_hands_tone2_tone4
👩🏼‍🤝‍👨🏿 woman_and_man_holding_hands_tone2_tone5
👩🏽‍🤝‍👨🏻 woman_and_man_holding_hands_tone3_tone1
👩🏽‍🤝‍👨🏼 woman_and_man_holding_hands_tone3_tone2
👫🏽 woman_and_man_holding_hands_tone3
👩🏽‍🤝‍👨🏾 woman_and_man_holding_hands_tone3_tone4
👩🏽‍🤝‍👨🏿 woman_and_man_holding_hands_tone3_tone5
👩🏾‍🤝‍👨🏻 woman_and_man_holding_hands_tone4_tone1
👩🏾‍🤝‍👨🏼 woman_and_man_holding_hands_tone4_tone2
👩🏾‍🤝‍👨🏽 woman_and_man_holding_hands_tone4_tone3
👫🏾 woman_and_man_holding_hands_tone4
👩🏾‍🤝‍👨🏿 woman_and_man_holding_hands_tone4_tone5
👩🏿‍🤝‍👨🏻 woman_and_man_holding_hands_tone5_tone1
👩🏿‍🤝‍👨🏼 woman_and_man_holding_hands_tone5_tone2
👩🏿‍🤝‍👨🏽 woman_and_man_holding_hands_tone5_tone3
👩🏿‍🤝‍👨🏾 woman_and_man_holding_hands_tone5_tone4
👫🏿 woman_and_man_holding_hands_tone5
👬 two_men_holding_hands men_holding_hands
👬🏻 men_holding_hands_tone1
👨🏻‍🤝‍👨🏼 men_holding_hands_tone1_tone2
👨🏻‍🤝‍👨🏽 men_holding_hands_tone1_tone3
👨🏻‍🤝‍👨🏾 men_holding_hands_tone1_tone4
👨🏻‍🤝‍👨🏿 men_holding_hands_tone1_tone5
👨🏼‍🤝‍👨🏻 men_holding_hands_tone2_tone1
👬🏼 men_holding_hands_tone2
👨🏼‍🤝‍👨🏽 men_holding_hands_tone2_tone3
👨🏼‍🤝‍👨🏾 men_holding_hands_tone2_tone4
👨🏼‍🤝‍👨🏿 men_holding_hands_tone2_tone5
👨🏽‍🤝‍👨🏻 men_holding_hands_tone3_tone1
👨🏽‍🤝‍👨🏼 men_holding_hands_tone3_tone2
👬🏽 men_holding_hands_tone3
👨🏽‍🤝‍👨🏾 men_holding_hands_tone3_tone4
👨🏽‍🤝‍👨🏿 men_holding_hands_tone3_tone5
👨🏾‍🤝‍👨🏻 men_holding_hands_tone4_tone1
👨🏾‍🤝‍👨🏼 men_holding_hands_tone4_tone2
👨🏾‍🤝‍👨🏽 men_holding_hands_tone4_tone3
👬🏾 men_holding_hands_tone4
👨🏾‍🤝‍👨🏿 men_holding_hands_tone4_tone5
👨🏿‍🤝‍👨🏻 men_holding_hands_tone5_tone1
👨🏿‍🤝‍👨🏼 men_holding_hands_tone5_tone2
👨🏿‍🤝‍👨🏽 men_holding_hands_tone5_tone3
👨🏿‍🤝‍👨🏾 men_holding_hands_tone5_tone4
👬🏿 men_holding_hands_tone5
💏 couplekiss couple_kiss
💏🏻 kiss_tone1
💏🏼 kiss_tone2
💏🏽 kiss_tone3
💏🏾 kiss_tone4
💏🏿 kiss_tone5
🧑🏻‍❤️‍💋‍🧑🏼 kiss_person_person_tone1_tone2
🧑🏻‍❤️‍💋‍🧑🏽 kiss_person_person_tone1_tone3
🧑🏻‍❤️‍💋‍🧑🏾 kiss_person_person_tone1_tone4
🧑🏻‍❤️‍💋‍🧑🏿 kiss_person_person_tone1_tone5
🧑🏼‍❤️‍💋‍🧑🏻 kiss_person_person_tone2_tone1
🧑🏼‍❤️‍💋‍🧑🏽 kiss_person_person_tone2_tone3
🧑🏼‍❤️‍💋‍🧑🏾 kiss_person_person_tone2_tone4
🧑🏼‍❤️‍💋‍🧑🏿 kiss_person_person_tone2_tone5
🧑🏽‍❤️‍💋‍🧑🏻 kiss_person_person_tone3_tone1
🧑🏽‍❤️‍💋‍🧑🏼 kiss_person_person_tone3_tone2
🧑🏽‍❤️‍💋‍🧑🏾 kiss_person_person_tone3_tone4
🧑🏽‍❤️‍💋‍🧑🏿 kiss_person_person_tone3_tone5
🧑🏾‍❤️‍💋‍🧑🏻 kiss_person_person_tone4_tone1
🧑🏾‍❤️‍💋‍🧑🏼 kiss_person_person_tone4_tone2
🧑🏾‍❤️‍💋‍🧑🏽 kiss_person_person_tone4_tone3
🧑🏾‍❤️‍💋‍🧑🏿 kiss_person_person_tone4_tone5
🧑🏿‍❤️‍💋‍🧑🏻 kiss_person_person_tone5_tone1
🧑🏿‍❤️‍💋‍🧑🏼 kiss_person_person_tone5_tone2
🧑🏿‍❤️‍💋‍🧑🏽 kiss_person_person_tone5_tone3
🧑🏿‍❤️‍💋‍🧑🏾 kiss_person_person_tone5_tone4
👩‍❤️‍💋‍👨 kiss_woman_man couplekiss_man_woman woman-kiss-man kiss_mw kiss_wm
👩🏻‍❤️‍💋‍👨🏻 kiss_woman_man_tone1
👩🏻‍❤️‍💋‍👨🏼 kiss_woman_man_tone1_tone2
👩🏻‍❤️‍💋‍👨🏽 kiss_woman_man_tone1_tone3
👩🏻‍❤️‍💋‍👨🏾 kiss_woman_man_tone1_tone4
👩🏻‍❤️‍💋‍👨🏿 kiss_woman_man_tone1_tone5
👩🏼‍❤️‍💋‍👨🏻 kiss_woman_man_tone2_tone1
👩🏼‍❤️‍💋‍👨🏼 kiss_woman_man_tone2
👩🏼‍❤️‍💋‍👨🏽 kiss_woman_man_tone2_tone3
👩🏼‍❤️‍💋‍👨🏾 kiss_woman_man_tone2_tone4
👩🏼‍❤️‍💋‍👨🏿 kiss_woman_man_tone2_tone5
👩🏽‍❤️‍💋‍👨🏻 kiss_woman_man_tone3_tone1
👩🏽‍❤️‍💋‍👨🏼 kiss_woman_man_tone3_tone2
👩🏽‍❤️‍💋‍👨🏽 kiss_woman_man_tone3
👩🏽‍❤️‍💋‍👨🏾 kiss_woman_man_tone3_tone4
👩🏽‍❤️‍💋‍👨🏿 kiss_woman_man_tone3_tone5
👩🏾‍❤️‍💋‍👨🏻 kiss_woman_man_tone4_tone1
👩🏾‍❤️‍💋‍👨🏼 kiss_woman_man_tone4_tone2
👩🏾‍❤️‍💋‍👨🏽 kiss_woman_man_tone4_tone3
👩🏾‍❤️‍💋‍👨🏾 kiss_woman_man_tone4
👩🏾‍❤️‍💋‍👨🏿 kiss_woman_man_tone4_tone5
👩🏿‍❤️‍💋‍👨🏻 kiss_woman_man_tone5_tone1
👩🏿‍❤️‍💋‍👨🏼 kiss_woman_man_tone5_tone2
👩🏿‍❤️‍💋‍👨🏽 kiss_woman_man_tone5_tone3
👩🏿‍❤️‍💋‍👨🏾 kiss_woman_man_tone5_tone4
👩🏿‍❤️‍💋‍👨🏿 kiss_woman_man_tone5
👨‍❤️‍💋‍👨 kiss_mm couplekiss_man_man couplekiss_mm kiss_man_man man-kiss-man
👨🏻‍❤️‍💋‍👨🏻 kiss_man_man_tone1
👨🏻‍❤️‍💋‍👨🏼 kiss_man_man_tone1_tone2
👨🏻‍❤️‍💋‍👨🏽 kiss_man_man_tone1_tone3
👨🏻‍❤️‍💋‍👨🏾 kiss_man_man_tone1_tone4
👨🏻‍❤️‍💋‍👨🏿 kiss_man_man_tone1_tone5
👨🏼‍❤️‍💋‍👨🏻 kiss_man_man_tone2_tone1
👨🏼‍❤️‍💋‍👨🏼 kiss_man_man_tone2
👨🏼‍❤️‍💋‍👨🏽 kiss_man_man_tone2_tone3
👨🏼‍❤️‍💋‍👨🏾 kiss_man_man_tone2_tone4
👨🏼‍❤️‍💋‍👨🏿 kiss_man_man_tone2_tone5
👨🏽‍❤️‍💋‍👨🏻 kiss_man_man_tone3_tone1
👨🏽‍❤️‍💋‍👨🏼 kiss_man_man_tone3_tone2
👨🏽‍❤️‍💋‍👨🏽 kiss_man_man_tone3
👨🏽‍❤️‍💋‍👨🏾 kiss_man_man_tone3_tone4
👨🏽‍❤️‍💋‍👨🏿 kiss_man_man_tone3_tone5
👨🏾‍❤️‍💋‍👨🏻 kiss_man_man_tone4_tone1
👨🏾‍❤️‍💋‍👨🏼 kiss_man_man_tone4_tone2
👨🏾‍❤️‍💋‍👨🏽 kiss_man_man_tone4_tone3
👨🏾‍❤️‍💋‍👨🏾 kiss_man_man_tone4
👨🏾‍❤️‍💋‍👨🏿 kiss_man_man_tone4_tone5
👨🏿‍❤️‍💋‍👨🏻 kiss_man_man_tone5_tone1
👨🏿‍❤️‍💋‍👨🏼 kiss_man_man_tone5_tone2
👨🏿‍❤️‍💋‍👨🏽 kiss_man_man_tone5_tone3
👨🏿‍❤️‍💋‍👨🏾 kiss_man_man_tone5_tone4
👨🏿‍❤️‍💋‍👨🏿 kiss_man_man_tone5
👩‍❤️‍💋‍👩 kiss_ww couplekiss_woman_woman couplekiss_ww woman-kiss-woman kiss_woman_woman
👩🏻‍❤️‍💋‍👩🏻 kiss_woman_woman_tone1
👩🏻‍❤️‍💋‍👩🏼 kiss_woman_woman_tone1_tone2
👩🏻‍❤️‍💋‍👩🏽 kiss_woman_woman_tone1_tone3
👩🏻‍❤️‍💋‍👩🏾 kiss_woman_woman_tone1_tone4
👩🏻‍❤️‍💋‍👩🏿 kiss_woman_woman_tone1_tone5
👩🏼‍❤️‍💋‍👩🏻 kiss_woman_woman_tone2_tone1
👩🏼‍❤️‍💋‍👩🏼 kiss_woman_woman_tone2
👩🏼‍❤️‍💋‍👩🏽 kiss_woman_woman_tone2_tone3
👩🏼‍❤️‍💋‍👩🏾 kiss_woman_woman_tone2_tone4
👩🏼‍❤️‍💋‍👩🏿 kiss_woman_woman_tone2_tone5
👩🏽‍❤️‍💋‍👩🏻 kiss_woman_woman_tone3_tone1
👩🏽‍❤️‍💋‍👩🏼 kiss_woman_woman_tone3_tone2
👩🏽‍❤️‍💋‍👩🏽 kiss_woman_woman_tone3
👩🏽‍❤️‍💋‍👩🏾 kiss_woman_woman_tone3_tone4
👩🏽‍❤️‍💋‍👩🏿 kiss_woman_woman_tone3_tone5
👩🏾‍❤️‍💋‍👩🏻 kiss_woman_woman_tone4_tone1
👩🏾‍❤️‍💋‍👩🏼 kiss_woman_woman_tone4_tone2
👩🏾‍❤️‍💋‍👩🏽 kiss_woman_woman_tone4_tone3
👩🏾‍❤️‍💋‍👩🏾 kiss_woman_woman_tone4
👩🏾‍❤️‍💋‍👩🏿 kiss_woman_woman_tone4_tone5
👩🏿‍❤️‍💋‍👩🏻 kiss_woman_woman_tone5_tone1
👩🏿‍❤️‍💋‍👩🏼 kiss_woman_woman_tone5_tone2
👩🏿‍❤️‍💋‍👩🏽 kiss_woman_woman_tone5_tone3
👩🏿‍❤️‍💋‍👩🏾 kiss_woman_woman_tone5_tone4
👩🏿‍❤️‍💋‍👩🏿 kiss_woman_woman_tone5
💑 couple_with_heart
💑🏻 couple_with_heart_tone1
💑🏼 couple_with_heart_tone2
💑🏽 couple_with_heart_tone3
💑🏾 couple_with_heart_tone4
💑🏿 couple_with_heart_tone5
🧑🏻‍❤️‍🧑🏼 couple_with_heart_person_person_tone1_tone2
🧑🏻‍❤️‍🧑🏽 couple_with_heart_person_person_tone1_tone3
🧑🏻‍❤️‍🧑🏾 couple_with_heart_person_person_tone1_tone4
🧑🏻‍❤️‍🧑🏿 couple_with_heart_person_person_tone1_tone5
🧑🏼‍❤️‍🧑🏻 couple_with_heart_person_person_tone2_tone1
🧑🏼‍❤️‍🧑🏽 couple_with_heart_person_person_tone2_tone3
🧑🏼‍❤️‍🧑🏾 couple_with_heart_person_person_tone2_tone4
🧑🏼‍❤️‍🧑🏿 couple_with_heart_person_person_tone2_tone5
🧑🏽‍❤️‍🧑🏻 couple_with_heart_person_person_tone3_tone1
🧑🏽‍❤️‍🧑🏼 couple_with_heart_person_person_tone3_tone2
🧑🏽‍❤️‍🧑🏾 couple_with_heart_person_person_tone3_tone4
🧑🏽‍❤️‍🧑🏿 couple_with_heart_person_person_tone3_tone5
🧑🏾‍❤️‍🧑🏻 couple_with_heart_person_person_tone4_tone1
🧑🏾‍❤️‍🧑🏼 couple_with_heart_person_person_tone4_tone2
🧑🏾‍❤️‍🧑🏽 couple_with_heart_person_person_tone4_tone3
🧑🏾‍❤️‍🧑🏿 couple_with_heart_person_person_tone4_tone5
🧑🏿‍❤️‍🧑🏻 couple_with_heart_person_person_tone5_tone1
🧑🏿‍❤️‍🧑🏼 couple_with_heart_person_person_tone5_tone2
🧑🏿‍❤️‍🧑🏽 couple_with_heart_person_person_tone5_tone3
🧑🏿‍❤️‍🧑🏾 couple_with_heart_person_person_tone5_tone4
👩‍❤️‍👨 couple_with_heart_woman_man woman-heart-man couple_with_heart_mw couple_with_heart_wm
👩🏻‍❤️‍👨🏻 couple_with_heart_woman_man_tone1
👩🏻‍❤️‍👨🏼 couple_with_heart_woman_man_tone1_tone2
👩🏻‍❤️‍👨🏽 couple_with_heart_woman_man_tone1_tone3
👩🏻‍❤️‍👨🏾 couple_with_heart_woman_man_tone1_tone4
👩🏻‍❤️‍👨🏿 couple_with_heart_woman_man_tone1_tone5
👩🏼‍❤️‍👨🏻 couple_with_heart_woman_man_tone2_tone1
👩🏼‍❤️‍👨🏼 couple_with_heart_woman_man_tone2
👩🏼‍❤️‍👨🏽 couple_with_heart_woman_man_tone2_tone3
👩🏼‍❤️‍👨🏾 couple_with_heart_woman_man_tone2_tone4
👩🏼‍❤️‍👨🏿 couple_with_heart_woman_man_tone2_tone5
👩🏽‍❤️‍👨🏻 couple_with_heart_woman_man_tone3_tone1
👩🏽‍❤️‍👨🏼 couple_with_heart_woman_man_tone3_tone2
👩🏽‍❤️‍👨🏽 couple_with_heart_woman_man_tone3
👩🏽‍❤️‍👨🏾 couple_with_heart_woman_man_tone3_tone4
👩🏽‍❤️‍👨🏿 couple_with_heart_woman_man_tone3_tone5
👩🏾‍❤️‍👨🏻 couple_with_heart_woman_man_tone4_tone1
👩🏾‍❤️‍👨🏼 couple_with_heart_woman_man_tone4_tone2
👩🏾‍❤️‍👨🏽 couple_with_heart_woman_man_tone4_tone3
👩🏾‍❤️‍👨🏾 couple_with_heart_woman_man_tone4
👩🏾‍❤️‍👨🏿 couple_with_heart_woman_man_tone4_tone5
👩🏿‍❤️‍👨🏻 couple_with_heart_woman_man_tone5_tone1
👩🏿‍❤️‍👨🏼 couple_with_heart_woman_man_tone5_tone2
👩🏿‍❤️‍👨🏽 couple_with_heart_woman_man_tone5_tone3
👩🏿‍❤️‍👨🏾 couple_with_heart_woman_man_tone5_tone4
👩🏿‍❤️‍👨🏿 couple_with_heart_woman_man_tone5
👨‍❤️‍👨 couple_mm couple_with_heart_man_man couple_with_heart_mm man-heart-man
👨🏻‍❤️‍👨🏻 couple_with_heart_man_man_tone1
👨🏻‍❤️‍👨🏼 couple_with_heart_man_man_tone1_tone2
👨🏻‍❤️‍👨🏽 couple_with_heart_man_man_tone1_tone3
👨🏻‍❤️‍👨🏾 couple_with_heart_man_man_tone1_tone4
👨🏻‍❤️‍👨🏿 couple_with_heart_man_man_tone1_tone5
👨🏼‍❤️‍👨🏻 couple_with_heart_man_man_tone2_tone1
👨🏼‍❤️‍👨🏼 couple_with_heart_man_man_tone2
👨🏼‍❤️‍👨🏽 couple_with_heart_man_man_tone2_tone3
👨🏼‍❤️‍👨🏾 couple_with_heart_man_man_tone2_tone4
👨🏼‍❤️‍👨🏿 couple_with_heart_man_man_tone2_tone5
👨🏽‍❤️‍👨🏻 couple_with_heart_man_man_tone3_tone1
👨🏽‍❤️‍👨🏼 couple_with_heart_man_man_tone3_tone2
👨🏽‍❤️‍👨🏽 couple_with_heart_man_man_tone3
👨🏽‍❤️‍👨🏾 couple_with_heart_man_man_tone3_tone4
👨🏽‍❤️‍👨🏿 couple_with_heart_man_man_tone3_tone5
👨🏾‍❤️‍👨🏻 couple_with_heart_man_man_tone4_tone1
👨🏾‍❤️‍👨🏼 couple_with_heart_man_man_tone4_tone2
👨🏾‍❤️‍👨🏽 couple_with_heart_man_man_tone4_tone3
👨🏾‍❤️‍👨🏾 couple_with_heart_man_man_tone4
👨🏾‍❤️‍👨🏿 couple_with_heart_man_man_tone4_tone5
👨🏿‍❤️‍👨🏻 couple_with_heart_man_man_tone5_tone1
👨🏿‍❤️‍👨🏼 couple_with_heart_man_man_tone5_tone2
👨🏿‍❤️‍👨🏽 couple_with_heart_man_man_tone5_tone3
👨🏿‍❤️‍👨🏾 couple_with_heart_man_man_tone5_tone4
👨🏿‍❤️‍👨🏿 couple_with_heart_man_man_tone5
👩‍❤️‍👩 couple_ww couple_with_heart_woman_woman couple_with_heart_ww woman-heart-woman
👩🏻‍❤️‍👩🏻 couple_with_heart_woman_woman_tone1
👩🏻‍❤️‍👩🏼 couple_with_heart_woman_woman_tone1_tone2
👩🏻‍❤️‍👩🏽 couple_with_heart_woman_woman_tone1_tone3
👩🏻‍❤️‍👩🏾 couple_with_heart_woman_woman_tone1_tone4
👩🏻‍❤️‍👩🏿 couple_with_heart_woman_woman_tone1_tone5
👩🏼‍❤️‍👩🏻 couple_with_heart_woman_woman_tone2_tone1
👩🏼‍❤️‍👩🏼 couple_with_heart_woman_woman_tone2
👩🏼‍❤️‍👩🏽 couple_with_heart_woman_woman_tone2_tone3
👩🏼‍❤️‍👩🏾 couple_with_heart_woman_woman_tone2_tone4
👩🏼‍❤️‍👩🏿 couple_with_heart_woman_woman_tone2_tone5
👩🏽‍❤️‍👩🏻 couple_with_heart_woman_woman_tone3_tone1
👩🏽‍❤️‍👩🏼 couple_with_heart_woman_woman_tone3_tone2
👩🏽‍❤️‍👩🏽 couple_with_heart_woman_woman_tone3
👩🏽‍❤️‍👩🏾 couple_with_heart_woman_woman_tone3_tone4
👩🏽‍❤️‍👩🏿 couple_with_heart_woman_woman_tone3_tone5
👩🏾‍❤️‍👩🏻 couple_with_heart_woman_woman_tone4_tone1
👩🏾‍❤️‍👩🏼 couple_with_heart_woman_woman_tone4_tone2
👩🏾‍❤️‍👩🏽 couple_with_heart_woman_woman_tone4_tone3
👩🏾‍❤️‍👩🏾 couple_with_heart_woman_woman_tone4
👩🏾‍❤️‍👩🏿 couple_with_heart_woman_woman_tone4_tone5
👩🏿‍❤️‍👩🏻 couple_with_heart_woman_woman_tone5_tone1
👩🏿‍❤️‍👩🏼 couple_with_heart_woman_woman_tone5_tone2
👩🏿‍❤️‍👩🏽 couple_with_heart_woman_woman_tone5_tone3
👩🏿‍❤️‍👩🏾 couple_with_heart_woman_woman_tone5_tone4
👩🏿‍❤️‍👩🏿 couple_with_heart_woman_woman_tone5
👨‍👩‍👦 family_man_woman_boy man-woman-boy family_mwb
👨‍👩‍👧 family_mwg family_man_woman_girl man-woman-girl
👨‍👩‍👧‍👦 family_mwgb family_man_woman_girl_boy man-woman-girl-boy
👨‍👩‍👦‍👦 family_mwbb family_man_woman_boy_boy man-woman-boy-boy
👨‍👩‍👧‍👧 family_mwgg family_man_woman_girl_girl man-woman-girl-girl
👨‍👨‍👦 family_mmb family_man_man_boy man-man-boy
👨‍👨‍👧 family_mmg family_man_man_girl man-man-girl
👨‍👨‍👧‍👦 family_mmgb family_man_man_girl_boy man-man-girl-boy
👨‍👨‍👦‍👦 family_mmbb family_man_man_boy_boy man-man-boy-boy
👨‍👨‍👧‍👧 family_mmgg family_man_man_girl_girl man-man-girl-girl
👩‍👩‍👦 family_wwb family_woman_woman_boy woman-woman-boy
👩‍👩‍👧 family_wwg family_woman_woman_girl woman-woman-girl
👩‍👩‍👧‍👦 family_wwgb family_woman_woman_girl_boy woman-woman-girl-boy
👩‍👩‍👦‍👦 family_wwbb family_woman_woman_boy_boy woman-woman-boy-boy
👩‍👩‍👧‍👧 family_wwgg family_woman_woman_girl_girl woman-woman-girl-girl
👨‍👦 family_man_boy man-boy family_mb
👨‍👦‍👦 family_man_boy_boy man-boy-boy family_mbb
👨‍👧 family_man_girl man-girl family_mg
👨‍👧‍👦 family_man_girl_boy man-girl-boy family_mgb
👨‍👧‍👧 family_man_girl_girl man-girl-girl family_mgg
👩‍👦 family_woman_boy woman-boy family_wb
👩‍👦‍👦 family_woman_boy_boy woman-boy-boy family_wbb
👩‍👧 family_woman_girl woman-girl family_wg
👩‍👧‍👦 family_woman_girl_boy woman-girl-boy family_wgb
👩‍👧‍👧 family_woman_girl_girl woman-girl-girl family_wgg
🗣️ speaking_head speaking_head_in_silhouette
👤 bust_in_silhouette
👥 busts_in_silhouette
🫂 people_hugging
👪 family
🧑‍🧑‍🧒 family_adult_adult_child family_aac
🧑‍🧑‍🧒‍🧒 family_adult_adult_child_child family_aacc
🧑‍🧒 family_adult_child family_aa family_ac
🧑‍🧒‍🧒 family_adult_child_child family_acc
👣 footprints
🫆 fingerprint
🐵 monkey_face
🐒 monkey
🦍 gorilla
🦧 orangutan
🐶 dog dog_face
🐕 dog2
🦮 guide_dog
🐕‍🦺 service_dog
🐩 poodle
🐺 wolf wolf_face
🦊 fox fox_face
🦝 raccoon
🐱 cat cat_face
🐈 cat2
🐈‍⬛ black_cat
🦁 lion_face lion
🐯 tiger tiger_face
🐅 tiger2
🐆 leopard
🐴 horse horse_face
🫎 moose
🫏 donkey
🐎 racehorse
🦄 unicorn unicorn_face
🦓 zebra zebra_face
🦌 deer
🦬 bison
🐮 cow cow_face
🐂 ox
🐃 water_buffalo
🐄 cow2
🐷 pig pig_face
🐖 pig2
🐗 boar
🐽 pig_nose
🐏 ram
🐑 sheep ewe
🐐 goat
🐪 dromedary_camel
🐫 camel two_hump_camel
🦙 llama
🦒 giraffe giraffe_face
🐘 elephant
🦣 mammoth
🦏 rhino rhinoceros
🦛 hippopotamus hippo
🐭 mouse mouse_face
🐁 mouse2
🐀 rat
🐹 hamster hamster_face
🐰 rabbit rabbit_face
🐇 rabbit2
🐿️ chipmunk
🦫 beaver
🦔 hedgehog
🦇 bat
🐻 bear bear_face
🐻‍❄️ polar_bear polar_bear_face
🐨 koala koala_face
🐼 panda_face panda
🦥 sloth
🦦 otter
🦨 skunk
🦘 kangaroo
🦡 badger
🐾 feet paw_prints
🦃 turkey
🐔 chicken chicken_face
🐓 rooster
🐣 hatching_chick
🐤 baby_chick
🐥 hatched_chick front_facing_baby_chick
🐦 bird bird_face
🐧 penguin penguin_face
🕊️ dove dove_of_peace
🦅 eagle
🦆 duck
🦢 swan
🦉 owl
🦤 dodo
🪶 feather
🦩 flamingo
🦚 peacock
🦜 parrot
🪽 wing
🐦‍⬛ black_bird
🪿 goose
🐦‍🔥 phoenix
🐸 frog frog_face
🐊 crocodile
🐢 turtle
🦎 lizard
🐍 snake
🐲 dragon_face
🐉 dragon
🦕 sauropod
🦖 t_rex t-rex trex
🐳 whale spouting_whale
🐋 whale2
🐬 dolphin flipper
🫍 orca
🦭 seal
🐟 fish
🐠 tropical_fish
🐡 blowfish
🦈 shark
🐙 octopus
🐚 shell spiral_shell
🪸 coral
🪼 jellyfish
🦀 crab
🦞 lobster
🦐 shrimp
🦑 squid
🦪 oyster
🐌 snail
🦋 butterfly
🐛 bug
🐜 ant
🐝 bee honeybee
🪲 beetle
🐞 lady_beetle ladybug
🦗 cricket
🪳 cockroach
🕷️ spider
🕸️ spider_web
🦂 scorpion
🦟 mosquito
🪰 fly
🪱 worm
🦠 microbe
💐 bouquet
🌸 cherry_blossom
💮 white_flower
🪷 lotus
🏵️ rosette
🌹 rose
🥀 wilted_rose wilted_flower
🌺 hibiscus
🌻 sunflower
🌼 blossom
🌷 tulip
🪻 hyacinth
🌱 seedling
🪴 potted_plant
🌲 evergreen_tree
🌳 deciduous_tree
🌴 palm_tree
🌵 cactus
🌾 ear_of_rice sheaf_of_rice
🌿 herb
☘️ shamrock
🍀 four_leaf_clover
🍁 maple_leaf
🍂 fallen_leaf
🍃 leaves leaf_fluttering_in_wind
🪹 empty_nest nest
🪺 nest_with_eggs
🍄 mushroom
🪾 leafless_tree
🍇 grapes
🍈 melon
🍉 watermelon
🍊 tangerine mandarin orange
🍋 lemon
🍋‍🟩 lime
🍌 banana
🍍 pineapple
🥭 mango
🍎 apple red_apple
🍏 green_apple
🍐 pear
🍑 peach
🍒 cherries
🍓 strawberry
🫐 blueberries
🥝 kiwi kiwi_fruit kiwifruit
🍅 tomato
🫒 olive
🥥 coconut
🥑 avocado
🍆 eggplant
🥔 potato
🥕 carrot
🌽 corn ear_of_corn
🌶️ hot_pepper
🫑 bell_pepper
🥒 cucumber
🥬 leafy_green
🥦 broccoli
🧄 garlic
🧅 onion
🥜 peanuts shelled_peanut
🫘 beans
🌰 chestnut
🫚 ginger_root ginger
🫛 pea_pod pea
🍄‍🟫 brown_mushroom
🫜 root_vegetable
🍞 bread
🥐 croissant
🥖 french_bread baguette_bread
🫓 flatbread
🥨 pretzel
🥯 bagel
🥞 pancakes
🧇 waffle
🧀 cheese cheese_wedge
🍖 meat_on_bone
🍗 poultry_leg
🥩 cut_of_meat
🥓 bacon
🍔 hamburger
🍟 fries french_fries
🍕 pizza
🌭 hotdog hot_dog
🥪 sandwich
🌮 taco
🌯 burrito
🫔 tamale
🥙 stuffed_flatbread stuffed_pita
🧆 falafel
🥚 egg
🍳 cooking fried_egg
🥘 shallow_pan_of_food paella
🍲 stew pot_of_food
🫕 fondue
🥣 bowl_with_spoon
🥗 salad green_salad
🍿 popcorn
🧈 butter
🧂 salt
🥫 canned_food
🍱 bento bento_box
🍘 rice_cracker
🍙 rice_ball
🍚 rice cooked_rice
🍛 curry curry_rice
🍜 ramen steaming_bowl
🍝 spaghetti
🍠 sweet_potato roasted_sweet_potato
🍢 oden
🍣 sushi
🍤 fried_shrimp
🍥 fish_cake fish_cake_with_swirl
🥮 moon_cake
🍡 dango
🥟 dumpling
🥠 fortune_cookie
🥡 takeout_box
🍦 icecream soft_serve soft_ice_cream
🍧 shaved_ice
🍨 ice_cream
🍩 doughnut
🍪 cookie
🎂 birthday birthday_cake
🍰 cake shortcake
🧁 cupcake
🥧 pie
🍫 chocolate_bar
🍬 candy
🍭 lollipop
🍮 custard pudding flan
🍯 honey_pot
🍼 baby_bottle
🥛 milk milk_glass glass_of_milk
☕ coffee hot_beverage
🫖 teapot
🍵 tea teacup_without_handle
🍶 sake
🍾 champagne bottle_with_popping_cork
🍷 wine_glass
🍸 cocktail cocktail_glass
🍹 tropical_drink
🍺 beer beer_mug
🍻 beers clinking_beer_mugs
🥂 champagne_glass clinking_glasses clinking_glass
🥃 tumbler_glass whisky
🫗 pouring_liquid pour
🥤 cup_with_straw
🧋 bubble_tea boba_drink
🧃 beverage_box juice_box
🧉 mate mate_drink
🧊 ice_cube ice
🥢 chopsticks
🍽️ fork_knife_plate plate_with_cutlery fork_and_knife_with_plate knife_fork_plate
🍴 fork_and_knife
🥄 spoon
🔪 knife hocho kitchen_knife
🫙 jar
🏺 amphora
🌍 earth_africa earth_europe globe_showing_europe_africa
🌎 earth_americas globe_showing_americas
🌏 earth_asia globe_showing_asia_australia
🌐 globe_with_meridians
🗺️ map world_map
🗾 japan map_of_japan japan_map
🧭 compass
🏔️ mountain_snow snow_capped_mountain
⛰️ mountain
🛘 landslide
🌋 volcano
🗻 mount_fuji
🏕️ camping
🏖️ beach beach_umbrella beach_with_umbrella
🏜️ desert
🏝️ island desert_island
🏞️ park national_park
🏟️ stadium
🏛️ classical_building
🏗️ construction_site building_construction
🧱 bricks brick
🪨 rock
🪵 wood
🛖 hut
🏘️ homes houses house_buildings
🏚️ house_abandoned derelict_house derelict_house_building
🏠 house
🏡 house_with_garden
🏢 office office_building
🏣 post_office japanese_post_office
🏤 european_post_office
🏥 hospital
🏦 bank
🏨 hotel
🏩 love_hotel
🏪 convenience_store
🏫 school
🏬 department_store
🏭 factory
🏯 japanese_castle
🏰 european_castle castle
💒 wedding
🗼 tokyo_tower
🗽 statue_of_liberty
⛪ church
🕌 mosque
🛕 hindu_temple
🕍 synagogue
⛩️ shinto_shrine
🕋 kaaba
⛲ fountain
⛺ tent
🌁 foggy
🌃 night_with_stars
🏙️ cityscape
🌄 sunrise_over_mountains
🌅 sunrise
🌆 city_dusk city_sunset cityscape_at_dusk
🌇 city_sunrise sunset
🌉 bridge_at_night
♨️ hotsprings hot_springs
🎠 carousel_horse
🛝 playground_slide slide
🎡 ferris_wheel
🎢 roller_coaster
💈 barber barber_pole
🎪 circus_tent
🚂 steam_locomotive locomotive
🚃 railway_car
🚄 bullettrain_side high_speed_train
🚅 bullettrain_front bullet_train
🚆 train2
🚇 metro
🚈 light_rail
🚉 station
🚊 tram
🚝 monorail
🚞 mountain_railway
🚋 train tram_car
🚌 bus
🚍 oncoming_bus
🚎 trolleybus
🚐 minibus
🚑 ambulance
🚒 fire_engine
🚓 police_car
🚔 oncoming_police_car
🚕 taxi
🚖 oncoming_taxi
🚗 red_car car automobile
🚘 oncoming_automobile
🚙 blue_car suv sport_utility_vehicle
🛻 pickup_truck
🚚 truck delivery_truck
🚛 articulated_lorry
🚜 tractor
🏎️ race_car racing_car
🏍️ motorcycle racing_motorcycle
🛵 motor_scooter motorbike
🦽 manual_wheelchair
🦼 motorized_wheelchair
🛺 auto_rickshaw
🚲 bike bicycle
🛴 scooter kick_scooter
🛹 skateboard
🛼 roller_skate
🚏 busstop bus_stop
🛣️ motorway
🛤️ railway_track railroad_track
🛢️ oil oil_drum
⛽ fuelpump fuel_pump
🛞 wheel
🚨 rotating_light police_car_light
🚥 traffic_light horizontal_traffic_light
🚦 vertical_traffic_light
🛑 octagonal_sign stop_sign
🚧 construction
⚓ anchor
🛟 ring_buoy lifebuoy
⛵ sailboat boat
🛶 canoe kayak
🚤 speedboat
🛳️ cruise_ship passenger_ship
⛴️ ferry
🛥️ motorboat motor_boat
🚢 ship
✈️ airplane
🛩️ airplane_small small_airplane
🛫 airplane_departure flight_departure
🛬 airplane_arriving flight_arrival airplane_arrival
🪂 parachute
💺 seat
🚁 helicopter
🚟 suspension_railway
🚠 mountain_cableway
🚡 aerial_tramway
🛰️ satellite_orbital artificial_satellite
🚀 rocket
🛸 flying_saucer
🛎️ bellhop bellhop_bell
🧳 luggage
⌛ hourglass hourglass_done
⏳ hourglass_flowing_sand hourglass_not_done
⌚ watch
⏰ alarm_clock
⏱️ stopwatch
⏲️ timer timer_clock
🕰️ clock mantelpiece_clock mantlepiece_clock
🕛 clock12 twelve_oclock
🕧 clock1230 twelve_thirty
🕐 clock1 one_oclock
🕜 clock130 one_thirty
🕑 clock2 two_oclock
🕝 clock230 two_thirty
🕒 clock3 three_oclock
🕞 clock330 three_thirty
🕓 clock4 four_oclock
🕟 clock430 four_thirty
🕔 clock5 five_oclock
🕠 clock530 five_thirty
🕕 clock6 six_oclock
🕡 clock630 six_thirty
🕖 clock7 seven_oclock
🕢 clock730 seven_thirty
🕗 clock8 eight_oclock
🕣 clock830 eight_thirty
🕘 clock9 nine_oclock
🕤 clock930 nine_thirty
🕙 clock10 ten_oclock
🕥 clock1030 ten_thirty
🕚 clock11 eleven_oclock
🕦 clock1130 eleven_thirty
🌑 new_moon
🌒 waxing_crescent_moon
🌓 first_quarter_moon
🌔 waxing_gibbous_moon moon
🌕 full_moon
🌖 waning_gibbous_moon
🌗 last_quarter_moon
🌘 waning_crescent_moon
🌙 crescent_moon
🌚 new_moon_with_face new_moon_face
🌛 first_quarter_moon_with_face first_quarter_moon_face
🌜 last_quarter_moon_with_face last_quarter_moon_face
🌡️ thermometer
☀️ sunny sun
🌝 full_moon_with_face full_moon_face
🌞 sun_with_face
🪐 ringed_planet saturn
⭐ star
🌟 star2 glowing_star
🌠 stars shooting_star
🌌 milky_way
☁️ cloud
⛅ partly_sunny
⛈️ thunder_cloud_rain cloud_with_lightning_and_rain thunder_cloud_and_rain stormy
🌤️ white_sun_small_cloud sun_behind_small_cloud white_sun_with_small_cloud mostly_sunny sun_small_cloud
🌥️ white_sun_cloud sun_behind_large_cloud white_sun_behind_cloud barely_sunny sun_behind_cloud cloudy
🌦️ white_sun_rain_cloud sun_behind_rain_cloud white_sun_behind_cloud_with_rain partly_sunny_rain sun_and_rain
🌧️ cloud_rain cloud_with_rain rain_cloud rainy
🌨️ cloud_snow cloud_with_snow snow_cloud snowy
🌩️ cloud_lightning cloud_with_lightning lightning lightning_cloud
🌪️ cloud_tornado tornado cloud_with_tornado tornado_cloud
🌫️ fog
🌬️ wind_blowing_face wind_face
🌀 cyclone
🌈 rainbow
🌂 closed_umbrella
☂️ umbrella2 open_umbrella
☔ umbrella umbrella_with_rain_drops umbrella_with_rain
⛱️ umbrella_on_ground parasol_on_ground
⚡ zap high_voltage
❄️ snowflake
☃️ snowman2 snowman_with_snow
⛄ snowman snowman_without_snow
☄️ comet
🔥 fire flame
💧 droplet
🌊 ocean water_wave
🎃 jack_o_lantern
🎄 christmas_tree
🎆 fireworks
🎇 sparkler
🧨 firecracker
✨ sparkles
🎈 balloon
🎉 tada party_popper party
🎊 confetti_ball
🎋 tanabata_tree
🎍 bamboo pine_decoration
🎎 dolls japanese_dolls
🎏 flags carp_streamer
🎐 wind_chime
🎑 rice_scene moon_ceremony moon_viewing_ceremony
🧧 red_envelope
🎀 ribbon
🎁 gift wrapped_gift
🎗️ reminder_ribbon
🎟️ tickets admission_tickets
🎫 ticket
🎖️ military_medal medal_military
🏆 trophy
🏅 medal medal_sports sports_medal
🥇 first_place 1st_place_medal first_place_medal 1st
🥈 second_place 2nd_place_medal second_place_medal 2nd
🥉 third_place 3rd_place_medal third_place_medal 3rd
⚽ soccer soccer_ball
⚾ baseball
🥎 softball
🏀 basketball
🏐 volleyball
🏈 football american_football
🏉 rugby_football
🎾 tennis
🥏 flying_disc
🎳 bowling
🏏 cricket_game cricket_bat_ball cricket_bat_and_ball
🏑 field_hockey field_hockey_stick_and_ball
🏒 hockey ice_hockey ice_hockey_stick_and_puck
🥍 lacrosse
🏓 ping_pong table_tennis table_tennis_paddle_and_ball
🏸 badminton badminton_racquet_and_shuttlecock
🥊 boxing_glove boxing_gloves
🥋 martial_arts_uniform karate_uniform
🥅 goal goal_net
⛳ golf flag_in_hole
⛸️ ice_skate
🎣 fishing_pole_and_fish fishing_pole
🤿 diving_mask
🎽 running_shirt_with_sash running_shirt
🎿 ski skis
🛷 sled
🥌 curling_stone
🎯 dart direct_hit bullseye
🪀 yo_yo yo-yo
🪁 kite
🔫 gun pistol water_pistol
🎱 8ball billiards pool_8_ball
🔮 crystal_ball
🪄 magic_wand
🎮 video_game controller
🕹️ joystick
🎰 slot_machine
🎲 game_die
🧩 jigsaw puzzle_piece
🧸 teddy_bear
🪅 pinata
🪩 mirror_ball disco disco_ball
🪆 nesting_dolls
♠️ spades spade_suit
♥️ hearts heart_suit
♦️ diamonds diamond_suit
♣️ clubs club_suit
♟️ chess_pawn
🃏 black_joker joker
🀄 mahjong mahjong_red_dragon
🎴 flower_playing_cards
🎭 performing_arts
🖼️ frame_photo framed_picture frame_with_picture
🎨 art palette artist_palette
🧵 thread
🪡 sewing_needle
🧶 yarn
🪢 knot
👓 eyeglasses glasses
🕶️ dark_sunglasses
🥽 goggles
🥼 lab_coat
🦺 safety_vest
👔 necktie
👕 shirt tshirt t_shirt
👖 jeans
🧣 scarf
🧤 gloves
🧥 coat
🧦 socks
👗 dress
👘 kimono
🥻 sari
🩱 one_piece_swimsuit one-piece_swimsuit
🩲 briefs swim_brief
🩳 shorts
👙 bikini
👚 womans_clothes
🪭 folding_hand_fan folding_fan
👛 purse
👜 handbag
👝 pouch clutch_bag
🛍️ shopping_bags shopping
🎒 school_satchel backpack
🩴 thong_sandal
👞 mans_shoe shoe
👟 athletic_shoe running_shoe sneaker
🥾 hiking_boot
🥿 womans_flat_shoe flat_shoe
👠 high_heel high_heeled_shoe
👡 sandal womans_sandal
🩰 ballet_shoes
👢 boot womans_boot
🪮 hair_pick
👑 crown
👒 womans_hat
🎩 tophat top_hat
🎓 mortar_board graduation_cap
🧢 billed_cap
🪖 military_helmet
⛑️ helmet_with_cross rescue_worker_helmet helmet_with_white_cross rescue_workers_helmet
📿 prayer_beads
💄 lipstick
💍 ring
💎 gem gem_stone
🔇 mute muted_speaker no_sound
🔈 speaker low_volume quiet_sound speaker_low_volume
🔉 sound medium_volumne speaker_medium_volume
🔊 loud_sound high_volume speaker_high_volume
📢 loudspeaker
📣 mega megaphone
📯 postal_horn
🔔 bell
🔕 no_bell bell_with_slash
🎼 musical_score
🎵 musical_note
🎶 notes musical_notes
🎙️ microphone2 studio_microphone
🎚️ level_slider
🎛️ control_knobs
🎤 microphone
🎧 headphones headphone
📻 radio
🎷 saxophone
🎺 trumpet
🪊 trombone
🪗 accordion
🎸 guitar
🎹 musical_keyboard
🎻 violin
🪕 banjo
🥁 drum drum_with_drumsticks
🪘 long_drum
🪇 maracas
🪈 flute
🪉 harp
📱 mobile_phone iphone android
📲 calling mobile_phone_arrow mobile_phone_with_arrow
☎️ telephone phone
📞 telephone_receiver
📟 pager
📠 fax fax_machine
🔋 battery
🪫 low_battery
🔌 electric_plug
💻 computer laptop
🖥️ desktop desktop_computer
🖨️ printer
⌨️ keyboard
🖱️ mouse_three_button computer_mouse three_button_mouse
🖲️ trackball
💽 minidisc computer_disk
💾 floppy_disk
💿 optical_disk cd
📀 dvd
🧮 abacus
🎥 movie_camera
🎞️ film_frames film_strip
📽️ projector film_projector
🎬 clapper clapper_board
📺 television tv
📷 camera
📸 camera_with_flash camera_flash
📹 video_camera
📼 vhs videocassette
🔍 mag magnifying_glass_tilted_left
🔎 mag_right magnifying_glass_tilted_right
🕯️ candle
💡 bulb light_bulb
🔦 flashlight
🏮 izakaya_lantern lantern red_paper_lantern
🪔 diya_lamp
📔 notebook_with_decorative_cover
📕 closed_book
📖 book open_book
📗 green_book
📘 blue_book
📙 orange_book
📚 books
📓 notebook
📒 ledger
📃 page_with_curl
📜 scroll
📄 page_facing_up
📰 newspaper
🗞️ newspaper2 newspaper_roll rolled_up_newspaper
📑 bookmark_tabs
🔖 bookmark
🏷️ label
🪙 coin
💰 moneybag money_bag
🪎 treasure_chest
💴 yen yen_banknote
💵 dollar dollar_banknote
💶 euro euro_banknote
💷 pound pound_banknote
💸 money_with_wings
💳 credit_card
🧾 receipt
💹 chart chart_increasing_with_yen
✉️ envelope
📧 e-mail email e_mail
📨 incoming_envelope
📩 envelope_with_arrow
📤 outbox_tray
📥 inbox_tray
📦 package
📫 mailbox closed_mailbox_with_raised_flag
📪 mailbox_closed closed_mailbox_with_lowered_flag
📬 mailbox_with_mail open_mailbox_with_raised_flag
📭 mailbox_with_no_mail open_mailbox_with_lowered_flag
📮 postbox
🗳️ ballot_box ballot_box_with_ballot
✏️ pencil2
✒️ black_nib
🖋️ pen_fountain fountain_pen lower_left_fountain_pen
🖊️ pen_ballpoint pen lower_left_ballpoint_pen
🖌️ paintbrush lower_left_paintbrush
🖍️ crayon lower_left_crayon
📝 pencil memo
💼 briefcase
📁 file_folder
📂 open_file_folder
🗂️ dividers card_index_dividers
📅 date
📆 calendar tear_off_calendar
🗒️ notepad_spiral spiral_notepad spiral_note_pad
🗓️ calendar_spiral spiral_calendar spiral_calendar_pad
📇 card_index
📈 chart_with_upwards_trend chart_increasing
📉 chart_with_downwards_trend chart_decreasing
📊 bar_chart
📋 clipboard
📌 pushpin
📍 round_pushpin
📎 paperclip
🖇️ paperclips linked_paperclips
📏 straight_ruler
📐 triangular_ruler
✂️ scissors
🗃️ card_box card_file_box
🗄️ file_cabinet
🗑️ wastebasket trashcan
🔒 lock locked
🔓 unlock unlocked
🔏 lock_with_ink_pen locked_with_pen
🔐 closed_lock_with_key locked_with_key
🔑 key
🗝️ key2 old_key
🔨 hammer
🪓 axe
⛏️ pick
⚒️ hammer_pick hammer_and_pick
🛠️ tools hammer_and_wrench
🗡️ dagger dagger_knife
⚔️ crossed_swords
💣 bomb
🪃 boomerang
🏹 bow_and_arrow archery
🛡️ shield
🪚 carpentry_saw
🔧 wrench
🪛 screwdriver
🔩 nut_and_bolt
⚙️ gear
🗜️ compression clamp
⚖️ scales balance_scale
🦯 probing_cane white_cane
🔗 link
⛓️‍💥 broken_chain
⛓️ chains
🪝 hook
🧰 toolbox
🧲 magnet
🪜 ladder
🪏 shovel
⚗️ alembic
🧪 test_tube
🧫 petri_dish
🧬 dna double_helix
🔬 microscope
🔭 telescope
📡 satellite satellite_antenna
💉 syringe
🩸 drop_of_blood
💊 pill
🩹 adhesive_bandage bandaid
🩼 crutch
🩺 stethoscope
🩻 x_ray x-ray xray
🚪 door
🛗 elevator
🪞 mirror
🪟 window
🛏️ bed
🛋️ couch couch_and_lamp
🪑 chair
🚽 toilet
🪠 plunger
🚿 shower
🛁 bathtub
🪤 mouse_trap
🪒 razor
🧴 squeeze_bottle lotion_bottle
🧷 safety_pin
🧹 broom
🧺 basket
🧻 roll_of_paper toilet_paper
🪣 bucket
🧼 soap
🫧 bubbles
🪥 toothbrush
🧽 sponge
🧯 fire_extinguisher
🛒 shopping_cart shopping_trolley
🚬 smoking cigarette
⚰️ coffin
🪦 headstone
⚱️ urn funeral_urn
🧿 nazar_amulet
🪬 hamsa
🗿 moyai moai
🪧 placard
🪪 identification_card id_card
🏧 atm atm_sign
🚮 put_litter_in_its_place litter_bin litter_in_bin_sign
🚰 potable_water
♿ wheelchair handicapped wheelchair_symbol
🚹 mens mens_room
🚺 womens womens_room
🚻 restroom bathroom
🚼 baby_symbol
🚾 water_closet wc
🛂 passport_control
🛃 customs
🛄 baggage_claim
🛅 left_luggage
⚠️ warning
🚸 children_crossing
⛔ no_entry
🚫 no_entry_sign prohibited
🚳 no_bicycles
🚭 no_smoking
🚯 do_not_litter no_littering
🚱 non-potable_water non_potable_water
🚷 no_pedestrians
📵 no_mobile_phones
🔞 underage no_one_under_18 no_one_under_eighteen
☢️ radioactive radioactive_sign
☣️ biohazard biohazard_sign
⬆️ arrow_up up_arrow
↗️ arrow_upper_right up_right_arrow
➡️ arrow_right right_arrow
↘️ arrow_lower_right down_right_arrow
⬇️ arrow_down down_arrow
↙️ arrow_lower_left down_left_arrow
⬅️ arrow_left left_arrow
↖️ arrow_upper_left up_left_arrow
↕️ arrow_up_down up_down_arrow
↔️ left_right_arrow
↩️ leftwards_arrow_with_hook arrow_left_hook right_arrow_curving_left
↪️ arrow_right_hook rightwards_arrow_with_hook left_arrow_curving_right
⤴️ arrow_heading_up right_arrow_curving_up
⤵️ arrow_heading_down right_arrow_curving_down
🔃 arrows_clockwise clockwise clockwise_vertical_arrows
🔄 arrows_counterclockwise counterclockwise counterclockwise_arrows_button
🔙 back back_arrow
🔚 end end_arrow
🔛 on_arrow on
🔜 soon soon_arrow
🔝 top top_arrow
🛐 place_of_worship worship_symbol
⚛️ atom atom_symbol
🕉️ om_symbol om
✡️ star_of_david
☸️ wheel_of_dharma
☯️ yin_yang
✝️ cross latin_cross
☦️ orthodox_cross
☪️ star_and_crescent
☮️ peace peace_symbol
🕎 menorah menorah_with_nine_branches
🔯 six_pointed_star dotted_six_pointed_star
🪯 khanda
♈ aries
♉ taurus
♊ gemini
♋ cancer
♌ leo
♍ virgo
♎ libra
♏ scorpius scorpio
♐ sagittarius
♑ capricorn
♒ aquarius
♓ pisces
⛎ ophiuchus
🔀 twisted_rightwards_arrows shuffle shuffle_tracks_button
🔁 repeat repeat_button
🔂 repeat_one repeat_single_button
▶️ arrow_forward play play_button
⏩ fast_forward fast_forward_button
⏭️ track_next next_track_button next_track black_right_pointing_double_triangle_with_vertical_bar
⏯️ play_pause play_or_pause_button black_right_pointing_triangle_with_double_vertical_bar
◀️ arrow_backward reverse reverse_button
⏪ rewind fast_reverse fast_reverse_button
⏮️ track_previous previous_track_button previous_track black_left_pointing_double_triangle_with_vertical_bar last_track_button
🔼 arrow_up_small upwards_button
⏫ arrow_double_up fast_up fast_up_button
🔽 arrow_down_small down downwards_button
⏬ arrow_double_down fast_down fast_down_button
⏸️ pause_button double_vertical_bar pause
⏹️ stop_button black_square_for_stop stop
⏺️ record_button black_circle_for_record record
⏏️ eject eject_button eject_symbol
🎦 cinema
🔅 low_brightness dim_button
🔆 high_brightness bright_button
📶 signal_strength antenna_bars
🛜 wireless
📳 vibration_mode
📴 mobile_phone_off
♀️ female_sign female
♂️ male_sign male
⚧️ transgender_symbol
✖️ heavy_multiplication_x multiplication multiply
➕ heavy_plus_sign plus
➖ heavy_minus_sign minus
➗ heavy_division_sign divide division
🟰 heavy_equals_sign
♾️ infinity
‼️ bangbang double_exclamation double_exclamation_mark
⁉️ interrobang exclamation_question exclamation_question_mark
❓ question question_mark red_question_mark
❔ grey_question white_question white_question_mark
❕ grey_exclamation white_exclamation white_exclamation_mark
❗ exclamation heavy_exclamation_mark red_exclamation_mark
〰️ wavy_dash
💱 currency_exchange
💲 heavy_dollar_sign
⚕️ medical_symbol staff_of_aesculapius medical
♻️ recycle recycling_symbol
⚜️ fleur-de-lis fleur_de_lis
🔱 trident trident_emblem
📛 name_badge
🔰 beginner japanese_symbol_for_beginner
⭕ hollow_red_circle o red_o
✅ white_check_mark check_mark_button
☑️ ballot_box_with_check check_box_with_check
✔️ heavy_check_mark check_mark
❌ cross_mark x
❎ negative_squared_cross_mark cross_mark_button
➰ curly_loop
➿ loop double_curly_loop
〽️ part_alternation_mark
✳️ eight_spoked_asterisk
✴️ eight_pointed_black_star eight_pointed_star
❇️ sparkle
©️ copyright
®️ registered
™️ trade_mark tm
🫟 splatter
#️⃣ hash number_sign keycap_number_sign
*️⃣ asterisk keycap_asterisk keycap_star
0️⃣ zero keycap_0
1️⃣ one keycap_1
2️⃣ two keycap_2
3️⃣ three keycap_3
4️⃣ four keycap_4
5️⃣ five keycap_5
6️⃣ six keycap_6
7️⃣ seven keycap_7
8️⃣ eight keycap_8
9️⃣ nine keycap_9
🔟 keycap_ten ten keycap_10
🔠 capital_abcd input_latin_uppercase
🔡 abcd input_latin_lowercase
🔢 input_numbers
🔣 symbols input_symbols
🔤 abc input_latin_letters
🅰️ a_blood a a_button_blood_type
🆎 ab_blood ab ab_button_blood_type
🅱️ b_blood b b_button_blood_type
🆑 cl_button cl
🆒 cool cool_button
🆓 free free_button
ℹ️ information_source information info
🆔 id_button id
Ⓜ️ circled_m m
🆕 new new_button
🆖 ng_button ng
🅾️ o_blood o2 o_button_blood_type
🆗 ok_button ok
🅿️ parking p_button
🆘 sos sos_button
🆙 up2 up up_button
🆚 vs_button vs
🈁 koko ja_here japanese_here_button
🈂️ ja_service_charge sa japanese_service_charge_button
🈷️ u6708 ja_monthly_amount japanese_monthly_amount_button
🈶 u6709 ja_not_free_of_carge japanese_not_free_of_charge_button
🈯 u6307 ja_reserved japanese_reserved_button
🉐 ideograph_advantage ja_bargain japanese_bargain_button
🈹 u5272 ja_discount japanese_discount_button
🈚 u7121 ja_free_of_charge japanese_free_of_charge_button
🈲 u7981 ja_prohibited japanese_prohibited_button
🉑 accept ja_acceptable japanese_acceptable_button
🈸 u7533 ja_application japanese_application_button
🈴 u5408 ja_passing_grade japanese_passing_grade_button
🈳 u7a7a ja_vacancy japanese_vacancy_button
㊗️ congratulations ja_congratulations japanese_congratulations_button
㊙️ secret ja_secret japanese_secret_button
🈺 u55b6 ja_open_for_business japanese_open_for_business_button
🈵 u6e80 ja_no_vacancy japanese_no_vacancy_button
🔴 red_circle
🟠 orange_circle large_orange_circle
🟡 yellow_circle large_yellow_circle
🟢 green_circle large_green_circle
🔵 blue_circle large_blue_circle
🟣 purple_circle large_purple_circle
🟤 brown_circle large_brown_circle
⚫ black_circle
⚪ white_circle
🟥 red_square large_red_square
🟧 orange_square large_orange_square
🟨 yellow_square large_yellow_square
🟩 green_square large_green_square
🟦 blue_square large_blue_square
🟪 purple_square large_purple_square
🟫 brown_square large_brown_square
⬛ black_large_square
⬜ white_large_square
◼️ black_medium_square
◻️ white_medium_square
◾ black_medium_small_square
◽ white_medium_small_square
▪️ black_small_square
▫️ white_small_square
🔶 large_orange_diamond
🔷 large_blue_diamond
🔸 small_orange_diamond
🔹 small_blue_diamond
🔺 small_red_triangle red_triangle_pointed_up
🔻 small_red_triangle_down red_triangle_pointed_down
💠 diamond_shape_with_a_dot_inside diamond_with_a_dot
🔘 radio_button
🔳 white_square_button
🔲 black_square_button
🏁 checkered_flag chequered_flag
🚩 triangular_flag_on_post triangular_flag
🎌 crossed_flags
🏴 flag_black black_flag waving_black_flag
🏳️ flag_white white_flag waving_white_flag
🏳️‍🌈 rainbow_flag gay_pride_flag rainbow-flag
🏳️‍⚧️ transgender_flag
🏴‍☠️ pirate_flag jolly_roger
🇦🇨 flag_ac ascension_island ac flag-ac flag_ascension_island
🇦🇩 flag_ad andorra ad flag-ad flag_andorra
🇦🇪 flag_ae united_arab_emirates ae flag-ae flag_united_arab_emirates
🇦🇫 flag_af afghanistan af flag-af flag_afghanistan
🇦🇬 flag_ag antigua_barbuda ag flag-ag flag_antigua_barbuda
🇦🇮 flag_ai anguilla ai flag-ai flag_anguilla
🇦🇱 flag_al albania al flag-al flag_albania
🇦🇲 flag_am armenia am flag-am flag_armenia
🇦🇴 flag_ao angola ao flag-ao flag_angola
🇦🇶 flag_aq antarctica aq flag-aq flag_antarctica
🇦🇷 flag_ar argentina ar flag-ar flag_argentina
🇦🇸 flag_as american_samoa as flag-as flag_american_samoa
🇦🇹 flag_at austria at flag-at flag_austria
🇦🇺 flag_au australia au flag-au flag_australia
🇦🇼 flag_aw aruba aw flag-aw flag_aruba
🇦🇽 flag_ax aland_islands ax flag-ax flag_aland_islands
🇦🇿 flag_az azerbaijan az flag-az flag_azerbaijan
🇧🇦 flag_ba bosnia_herzegovina ba flag-ba flag_bosnia_herzegovina
🇧🇧 flag_bb barbados bb flag-bb flag_barbados
🇧🇩 flag_bd bangladesh bd flag-bd flag_bangladesh
🇧🇪 flag_be belgium be flag-be flag_belgium
🇧🇫 flag_bf burkina_faso bf flag-bf flag_burkina_faso
🇧🇬 flag_bg bulgaria bg flag-bg flag_bulgaria
🇧🇭 flag_bh bahrain bh flag-bh flag_bahrain
🇧🇮 flag_bi burundi bi flag-bi flag_burundi
🇧🇯 flag_bj benin bj flag-bj flag_benin
🇧🇱 flag_bl st_barthelemy bl flag-bl flag_st_barthelemy
🇧🇲 flag_bm bermuda bm flag-bm flag_bermuda
🇧🇳 flag_bn brunei bn flag-bn flag_brunei
🇧🇴 flag_bo bolivia bo flag-bo flag_bolivia
🇧🇶 flag_bq caribbean_netherlands bq flag-bq flag_caribbean_netherlands
🇧🇷 flag_br brazil br flag-br flag_brazil
🇧🇸 flag_bs bahamas bs flag-bs flag_bahamas
🇧🇹 flag_bt bhutan bt flag-bt flag_bhutan
🇧🇻 flag_bv bouvet_island bv flag-bv flag_bouvet_island
🇧🇼 flag_bw botswana bw flag-bw flag_botswana
🇧🇾 flag_by belarus by flag-by flag_belarus
🇧🇿 flag_bz belize bz flag-bz flag_belize
🇨🇦 flag_ca canada ca flag-ca flag_canada
🇨🇨 flag_cc cocos_islands cc flag-cc flag_cocos_keeling_islands
🇨🇩 flag_cd congo_kinshasa congo flag-cd flag_congo_kinshasa
🇨🇫 flag_cf central_african_republic cf flag-cf flag_central_african_republic
🇨🇬 flag_cg congo_brazzaville cg flag-cg flag_congo_brazzaville
🇨🇭 flag_ch switzerland ch flag-ch flag_switzerland
🇨🇮 flag_ci cote_divoire ci flag-ci flag_cote_divoire
🇨🇰 flag_ck cook_islands ck flag-ck flag_cook_islands
🇨🇱 flag_cl chile flag-cl flag_chile
🇨🇲 flag_cm cameroon cm flag-cm flag_cameroon
🇨🇳 flag_cn cn flag-cn china flag_china
🇨🇴 flag_co colombia co flag-co flag_colombia
🇨🇵 flag_cp clipperton_island cp flag-cp flag_clipperton_island
🇨🇶 flag_cq flag_sark flag-sark sark
🇨🇷 flag_cr costa_rica cr flag-cr flag_costa_rica
🇨🇺 flag_cu cuba cu flag-cu flag_cuba
🇨🇻 flag_cv cape_verde cv flag-cv flag_cape_verde
🇨🇼 flag_cw curacao cw flag-cw flag_curacao
🇨🇽 flag_cx christmas_island cx flag-cx flag_christmas_island
🇨🇾 flag_cy cyprus cy flag-cy flag_cyprus
🇨🇿 flag_cz czech_republic cz flag-cz czechia flag_czechia
🇩🇪 flag_de de flag-de germany flag_germany
🇩🇬 flag_dg diego_garcia dg flag-dg flag_diego_garcia
🇩🇯 flag_dj djibouti dj flag-dj flag_djibouti
🇩🇰 flag_dk denmark dk flag-dk flag_denmark
🇩🇲 flag_dm dominica dm flag-dm flag_dominica
🇩🇴 flag_do dominican_republic do flag-do flag_dominican_republic
🇩🇿 flag_dz algeria dz flag-dz flag_algeria
🇪🇦 flag_ea ceuta_melilla ea flag-ea flag_ceuta_melilla
🇪🇨 flag_ec ecuador ec flag-ec flag_ecuador
🇪🇪 flag_ee estonia ee flag-ee flag_estonia
🇪🇬 flag_eg egypt eg flag-eg flag_egypt
🇪🇭 flag_eh western_sahara eh flag-eh flag_western_sahara
🇪🇷 flag_er eritrea er flag-er flag_eritrea
🇪🇸 flag_es es flag-es spain flag_spain
🇪🇹 flag_et ethiopia et flag-et flag_ethiopia
🇪🇺 flag_eu eu european_union flag-eu flag_european_union
🇫🇮 flag_fi finland fi flag-fi flag_finland
🇫🇯 flag_fj fiji fj flag-fj flag_fiji
🇫🇰 flag_fk falkland_islands fk flag-fk flag_falkland_islands
🇫🇲 flag_fm micronesia fm flag-fm flag_micronesia
🇫🇴 flag_fo faroe_islands fo flag-fo flag_faroe_islands
🇫🇷 flag_fr fr flag-fr france flag_france
🇬🇦 flag_ga gabon ga flag-ga flag_gabon
🇬🇧 flag_gb gb uk flag-gb united_kingdom flag_united_kingdom
🇬🇩 flag_gd grenada gd flag-gd flag_grenada
🇬🇪 flag_ge georgia ge flag-ge flag_georgia
🇬🇫 flag_gf french_guiana gf flag-gf flag_french_guiana
🇬🇬 flag_gg guernsey gg flag-gg flag_guernsey
🇬🇭 flag_gh ghana gh flag-gh flag_ghana
🇬🇮 flag_gi gibraltar gi flag-gi flag_gibraltar
🇬🇱 flag_gl greenland gl flag-gl flag_greenland
🇬🇲 flag_gm gambia gm flag-gm flag_gambia
🇬🇳 flag_gn guinea gn flag-gn flag_guinea
🇬🇵 flag_gp guadeloupe gp flag-gp flag_guadeloupe
🇬🇶 flag_gq equatorial_guinea gq flag-gq flag_equatorial_guinea
🇬🇷 flag_gr greece gr flag-gr flag_greece
🇬🇸 flag_gs south_georgia_south_sandwich_islands gs flag-gs flag_south_georgia_south_sandwich_islands
🇬🇹 flag_gt guatemala gt flag-gt flag_guatemala
🇬🇺 flag_gu guam gu flag-gu flag_guam
🇬🇼 flag_gw guinea_bissau gw flag-gw flag_guinea_bissau
🇬🇾 flag_gy guyana gy flag-gy flag_guyana
🇭🇰 flag_hk hong_kong hk flag-hk flag_hong_kong_sar_china
🇭🇲 flag_hm heard_mcdonald_islands hm flag-hm flag_heard_island_mcdonald_islands
🇭🇳 flag_hn honduras hn flag-hn flag_honduras
🇭🇷 flag_hr croatia hr flag-hr flag_croatia
🇭🇹 flag_ht haiti ht flag-ht flag_haiti
🇭🇺 flag_hu hungary hu flag-hu flag_hungary
🇮🇨 flag_ic canary_islands ic flag-ic flag_canary_islands
🇮🇩 flag_id indonesia flag-id flag_indonesia
🇮🇪 flag_ie ireland ie flag-ie flag_ireland
🇮🇱 flag_il israel il flag-il flag_israel
🇮🇲 flag_im isle_of_man im flag-im flag_isle_of_man
🇮🇳 flag_in india in flag-in flag_india
🇮🇴 flag_io british_indian_ocean_territory io flag-io flag_british_indian_ocean_territory
🇮🇶 flag_iq iraq iq flag-iq flag_iraq
🇮🇷 flag_ir iran ir flag-ir flag_iran
🇮🇸 flag_is iceland is flag-is flag_iceland
🇮🇹 flag_it it flag-it italy flag_italy
🇯🇪 flag_je jersey je flag-je flag_jersey
🇯🇲 flag_jm jamaica jm flag-jm flag_jamaica
🇯🇴 flag_jo jordan jo flag-jo flag_jordan
🇯🇵 flag_jp jp flag-jp flag_japan
🇰🇪 flag_ke kenya ke flag-ke flag_kenya
🇰🇬 flag_kg kyrgyzstan kg flag-kg flag_kyrgyzstan
🇰🇭 flag_kh cambodia kh flag-kh flag_cambodia
🇰🇮 flag_ki kiribati ki flag-ki flag_kiribati
🇰🇲 flag_km comoros km flag-km flag_comoros
🇰🇳 flag_kn st_kitts_nevis kn flag-kn flag_st_kitts_nevis
🇰🇵 flag_kp north_korea kp flag-kp flag_north_korea
🇰🇷 flag_kr kr flag-kr south_korea flag_south_korea
🇰🇼 flag_kw kuwait kw flag-kw flag_kuwait
🇰🇾 flag_ky cayman_islands ky flag-ky flag_cayman_islands
🇰🇿 flag_kz kazakhstan kz flag-kz flag_kazakhstan
🇱🇦 flag_la laos la flag-la flag_laos
🇱🇧 flag_lb lebanon lb flag-lb flag_lebanon
🇱🇨 flag_lc st_lucia lc flag-lc flag_st_lucia
🇱🇮 flag_li liechtenstein li flag-li flag_liechtenstein
🇱🇰 flag_lk sri_lanka lk flag-lk flag_sri_lanka
🇱🇷 flag_lr liberia lr flag-lr flag_liberia
🇱🇸 flag_ls lesotho ls flag-ls flag_lesotho
🇱🇹 flag_lt lithuania lt flag-lt flag_lithuania
🇱🇺 flag_lu luxembourg lu flag-lu flag_luxembourg
🇱🇻 flag_lv latvia lv flag-lv flag_latvia
🇱🇾 flag_ly libya ly flag-ly flag_libya
🇲🇦 flag_ma morocco ma flag-ma flag_morocco
🇲🇨 flag_mc monaco mc flag-mc flag_monaco
🇲🇩 flag_md moldova md flag-md flag_moldova
🇲🇪 flag_me montenegro me flag-me flag_montenegro
🇲🇫 flag_mf st_martin mf flag-mf flag_st_martin
🇲🇬 flag_mg madagascar mg flag-mg flag_madagascar
🇲🇭 flag_mh marshall_islands mh flag-mh flag_marshall_islands
🇲🇰 flag_mk macedonia mk flag-mk flag_north_macedonia
🇲🇱 flag_ml mali ml flag-ml flag_mali
🇲🇲 flag_mm myanmar mm flag-mm burma flag_myanmar_burma
🇲🇳 flag_mn mongolia mn flag-mn flag_mongolia
🇲🇴 flag_mo macau mo flag-mo macao flag_macao_sar_china
🇲🇵 flag_mp northern_mariana_islands mp flag-mp flag_northern_mariana_islands
🇲🇶 flag_mq martinique mq flag-mq flag_martinique
🇲🇷 flag_mr mauritania mr flag-mr flag_mauritania
🇲🇸 flag_ms montserrat ms flag-ms flag_montserrat
🇲🇹 flag_mt malta mt flag-mt flag_malta
🇲🇺 flag_mu mauritius mu flag-mu flag_mauritius
🇲🇻 flag_mv maldives mv flag-mv flag_maldives
🇲🇼 flag_mw malawi mw flag-mw flag_malawi
🇲🇽 flag_mx mexico mx flag-mx flag_mexico
🇲🇾 flag_my malaysia my flag-my flag_malaysia
🇲🇿 flag_mz mozambique mz flag-mz flag_mozambique
🇳🇦 flag_na namibia na flag-na flag_namibia
🇳🇨 flag_nc new_caledonia nc flag-nc flag_new_caledonia
🇳🇪 flag_ne niger ne flag-ne flag_niger
🇳🇫 flag_nf norfolk_island nf flag-nf flag_norfolk_island
🇳🇬 flag_ng nigeria flag-ng flag_nigeria
🇳🇮 flag_ni nicaragua ni flag-ni flag_nicaragua
🇳🇱 flag_nl netherlands nl flag-nl flag_netherlands
🇳🇴 flag_no norway no flag-no flag_norway
🇳🇵 flag_np nepal np flag-np flag_nepal
🇳🇷 flag_nr nauru nr flag-nr flag_nauru
🇳🇺 flag_nu niue nu flag-nu flag_niue
🇳🇿 flag_nz new_zealand nz flag-nz flag_new_zealand
🇴🇲 flag_om oman flag-om flag_oman
🇵🇦 flag_pa panama pa flag-pa flag_panama
🇵🇪 flag_pe peru pe flag-pe flag_peru
🇵🇫 flag_pf french_polynesia pf flag-pf flag_french_polynesia
🇵🇬 flag_pg papua_new_guinea pg flag-pg flag_papua_new_guinea
🇵🇭 flag_ph philippines ph flag-ph flag_philippines
🇵🇰 flag_pk pakistan pk flag-pk flag_pakistan
🇵🇱 flag_pl poland pl flag-pl flag_poland
🇵🇲 flag_pm st_pierre_miquelon pm flag-pm flag_st_pierre_miquelon
🇵🇳 flag_pn pitcairn_islands pn flag-pn flag_pitcairn_islands
🇵🇷 flag_pr puerto_rico pr flag-pr flag_puerto_rico
🇵🇸 flag_ps palestinian_territories ps flag-ps flag_palestinian_territories
🇵🇹 flag_pt portugal pt flag-pt flag_portugal
🇵🇼 flag_pw palau pw flag-pw flag_palau
🇵🇾 flag_py paraguay py flag-py flag_paraguay
🇶🇦 flag_qa qatar qa flag-qa flag_qatar
🇷🇪 flag_re reunion re flag-re flag_reunion
🇷🇴 flag_ro romania ro flag-ro flag_romania
🇷🇸 flag_rs serbia rs flag-rs flag_serbia
🇷🇺 flag_ru ru flag-ru russia flag_russia
🇷🇼 flag_rw rwanda rw flag-rw flag_rwanda
🇸🇦 flag_sa saudi_arabia saudiarabia saudi flag-sa flag_saudi_arabia
🇸🇧 flag_sb solomon_islands sb flag-sb flag_solomon_islands
🇸🇨 flag_sc seychelles sc flag-sc flag_seychelles
🇸🇩 flag_sd sudan sd flag-sd flag_sudan
🇸🇪 flag_se sweden se flag-se flag_sweden
🇸🇬 flag_sg singapore sg flag-sg flag_singapore
🇸🇭 flag_sh st_helena sh flag-sh flag_st_helena_ascension_tristan_da_cunha
🇸🇮 flag_si slovenia si flag-si flag_slovenia
🇸🇯 flag_sj svalbard_jan_mayen sj flag-sj flag_svalbard_jan_mayen
🇸🇰 flag_sk slovakia sk flag-sk flag_slovakia
🇸🇱 flag_sl sierra_leone sl flag-sl flag_sierra_leone
🇸🇲 flag_sm san_marino sm flag-sm flag_san_marino
🇸🇳 flag_sn senegal sn flag-sn flag_senegal
🇸🇴 flag_so somalia so flag-so flag_somalia
🇸🇷 flag_sr suriname sr flag-sr flag_suriname
🇸🇸 flag_ss south_sudan ss flag-ss flag_south_sudan
🇸🇹 flag_st sao_tome_principe st flag-st flag_sao_tome_principe
🇸🇻 flag_sv el_salvador sv flag-sv flag_el_salvador
🇸🇽 flag_sx sint_maarten sx flag-sx flag_sint_maarten
🇸🇾 flag_sy syria sy flag-sy flag_syria
🇸🇿 flag_sz swaziland sz flag-sz eswatini flag_eswatini
🇹🇦 flag_ta tristan_da_cunha ta flag-ta flag_tristan_da_cunha
🇹🇨 flag_tc turks_caicos_islands tc flag-tc flag_turks_caicos_islands
🇹🇩 flag_td chad td flag-td flag_chad
🇹🇫 flag_tf french_southern_territories tf flag-tf flag_french_southern_and_antarctic_lands
🇹🇬 flag_tg togo tg flag-tg flag_togo
🇹🇭 flag_th thailand th flag-th flag_thailand
🇹🇯 flag_tj tajikistan tj flag-tj flag_tajikistan
🇹🇰 flag_tk tokelau tk flag-tk flag_tokelau
🇹🇱 flag_tl timor_leste tl flag-tl flag_timor_leste
🇹🇲 flag_tm turkmenistan flag-tm flag_turkmenistan
🇹🇳 flag_tn tunisia tn flag-tn flag_tunisia
🇹🇴 flag_to tonga to flag-to flag_tonga
🇹🇷 flag_tr tr flag-tr turkey_tr flag_turkiye
🇹🇹 flag_tt trinidad_tobago tt flag-tt flag_trinidad_tobago
🇹🇻 flag_tv tuvalu flag-tv flag_tuvalu
🇹🇼 flag_tw taiwan tw flag-tw flag_taiwan
🇹🇿 flag_tz tanzania tz flag-tz flag_tanzania
🇺🇦 flag_ua ukraine ua flag-ua flag_ukraine
🇺🇬 flag_ug uganda ug flag-ug flag_uganda
🇺🇲 flag_um us_outlying_islands um flag-um flag_us_outlying_islands
🇺🇳 united_nations flag-un flag_un un flag_united_nations
🇺🇸 flag_us us flag-us united_states usa flag_united_states
🇺🇾 flag_uy uruguay uy flag-uy flag_uruguay
🇺🇿 flag_uz uzbekistan uz flag-uz flag_uzbekistan
🇻🇦 flag_va vatican_city va flag-va flag_vatican_city
🇻🇨 flag_vc st_vincent_grenadines vc flag-vc flag_st_vincent_grenadines
🇻🇪 flag_ve venezuela ve flag-ve flag_venezuela
🇻🇬 flag_vg british_virgin_islands vg flag-vg flag_british_virgin_islands
🇻🇮 flag_vi us_virgin_islands vi flag-vi flag_us_virgin_islands
🇻🇳 flag_vn vietnam vn flag-vn flag_vietnam
🇻🇺 flag_vu vanuatu vu flag-vu flag_vanuatu
🇼🇫 flag_wf wallis_futuna wf flag-wf flag_wallis_futuna
🇼🇸 flag_ws samoa ws flag-ws flag_samoa
🇽🇰 flag_xk kosovo xk flag-xk flag_kosovo
🇾🇪 flag_ye yemen ye flag-ye flag_yemen
🇾🇹 flag_yt mayotte yt flag-yt flag_mayotte
🇿🇦 flag_za south_africa za flag-za flag_south_africa
🇿🇲 flag_zm zambia zm flag-zm flag_zambia
🇿🇼 flag_zw zimbabwe zw flag-zw flag_zimbabwe
🏴󠁧󠁢󠁥󠁮󠁧󠁿 england flag-england flag_gbeng flag_england
🏴󠁧󠁢󠁳󠁣󠁴󠁿 scotland flag-scotland flag_gbsct flag_scotland
🏴󠁧󠁢󠁷󠁬󠁳󠁿 wales flag-wales flag_gbwls flag_wales`;
