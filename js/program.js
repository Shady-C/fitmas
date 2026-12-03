// Fitmas program data: phases, exercise pools, fixed blocks, benchmarks and coach lines.
// Pure data. Read by plan.js (plan building) and by the UI.

// ex(id, name, pattern, tier, cue, perSide?, { demo, demoNote }?): the options may also come
// sixth when the move is not one-sided. `demo` names the move's exerciseapi.dev id (see demos
// below); `demoNote` is one line on how our version differs from the demo. No demo: cue only.
const ex = (id, name, pattern, tier, cue, perSide = false, opts = {}) => {
  const o = typeof perSide === 'object' && perSide ? perSide : opts;
  const side = perSide === true;
  const e = side ? { id, name, pattern, tier, cue, perSide: true } : { id, name, pattern, tier, cue };
  if (o.demo) e.demo = o.demo;
  if (o.demoNote) e.demoNote = o.demoNote;
  return e;
};

export const PROGRAM = {
  title: 'Fitmas',
  subtitle: 'The Final Push',
  startDate: '2026-12-01',
  totalDays: 30,
  phaseLength: 5,
  defaultVoice: 'savage',
  // Names shown in Settings for each voice in `coach` below. A voice without an entry shows its key.
  voices: {
    savage: { name: 'Savage', desc: 'Profane tough love.' },
    clean: { name: 'Clean radio', desc: 'Same bite, no swearing.' },
  },
  // Optional sign-in, sync and Crew (Supabase). Both empty: Fitmas stays local-only.
  // The anon key is public by design; row-level security protects the data.
  cloud: { url: 'https://kpqtbakoundymhvxlxtc.supabase.co', anonKey: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImtwcXRiYWtvdW5keW1odnhseHRjIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYyNzM5NzUsImV4cCI6MjExMTg0OTk3NX0.IEweHpKSD8oGwrATCEScd_kq5wAhOag0_TX1HPIRRXI' },

  phases: [
    { name: 'Foundation', work: 25, rest: 35, tiers: [1, 1], blurb: 'Learn the moves. Own the form.' },
    { name: 'Activation', work: 30, rest: 30, tiers: [1, 2], blurb: 'Even split. Harder moves start showing up.' },
    { name: 'Endurance', work: 35, rest: 25, tiers: [1, 2], blurb: 'More work, less rest. Keep breathing.' },
    { name: 'Strength', work: 40, rest: 20, tiers: [2, 3], blurb: 'The hard variations arrive. Grind them out.' },
    { name: 'Performance', work: 45, rest: 15, tiers: [2, 3], blurb: 'Short rests. Sharp form. No coasting.' },
    { name: 'Final form', work: 50, rest: 10, tiers: [2, 3], blurb: 'Ten seconds of rest. Finish what you started.' },
  ],

  lightDays: [6, 12, 18, 24],
  light: { work: 25, rest: 35, tiers: [1, 1] },
  rounds: 2,
  hiitSlots: 4,

  // Exercise demos (clips and "How to" sheets from exerciseapi.dev), served through the
  // Cloudflare Worker in worker/. Empty endpoint = feature off: every move shows its cue only,
  // exactly as before. See the README ("Exercise demos") to deploy a Worker and switch it on.
  demos: { endpoint: 'https://fitmas-demos.visiontech.workers.dev' },

  patterns: [
    { id: 'squat', label: 'Squat / lunge', muscles: 'Quads, glutes, adductors' },
    { id: 'posterior', label: 'Posterior chain', muscles: 'Glutes, hamstrings, lower back' },
    { id: 'push', label: 'Push', muscles: 'Chest, shoulders, triceps' },
    { id: 'pull', label: 'Pull', muscles: 'Upper back, lats, rear delts, biceps' },
    { id: 'core', label: 'Core', muscles: 'Abs, obliques, deep core' },
  ],

  warmup: [
    { name: 'Jumping jacks or step jacks', cue: 'Jump or step your feet wide while your arms sweep overhead.', seconds: 30, demo: 'Jumping_Jacks' },
    { name: 'Arm circles and swings', cue: 'Circle your arms both ways, then swing them across your chest and open.', seconds: 30, demo: 'Arm_Circles' },
    { name: 'Hip circles and hinges', cue: 'Draw big circles with your hips, then hinge forward with a flat back.', seconds: 30 },
    { name: 'Squat to overhead reach', cue: 'Squat down, then stand tall and reach both arms high overhead.', seconds: 30, demo: 'Bodyweight_Squat', demoNote: 'The demo shows the squat; add the overhead reach as you stand.' },
  ],

  mobility: [
    { name: "World's greatest stretch", cue: 'From a deep lunge, drop your elbow to your instep, then rotate and reach to the sky.', seconds: 60, perSide: true, demo: 'Worlds_Greatest_Stretch' },
    { name: '90/90 hip switches', cue: 'Sit with both knees bent at 90 degrees and rotate them side to side.', seconds: 30, demo: '90-90_Hip_Stretch_Transition' },
    { name: 'Deep squat hold', cue: 'Sink into your deepest squat, heels down and chest up, and breathe.', seconds: 30, demo: 'Garland_Pose', demoNote: 'Same deep squat as the demo; keep your hands wherever helps you balance.' },
    { name: 'Cat-cow', cue: 'On hands and knees, round your spine up, then let your belly drop and look up.', seconds: 30, demo: 'Cat-Cow_Pose' },
    { name: 'Wall angels', cue: 'With your back flat on the wall, slide your arms up and down like a slow snow angel.', seconds: 30, demo: 'Wall_Angels' },
    { name: 'Downward dog', cue: 'Push your hips up and back into an upside-down V and press your heels down.', seconds: 60, demo: 'Downward_Facing_Dog' },
  ],

  exercises: [
    // Squat / lunge
    ex('bodyweight-squat', 'Bodyweight squat', 'squat', 1, 'Sit your hips back and down until your thighs are level, then stand.', { demo: 'Bodyweight_Squat' }),
    ex('wall-sit', 'Wall sit', 'squat', 1, 'Slide down the wall until your knees are at 90 degrees and hold.', { demo: 'Wall_Sit' }),
    ex('reverse-lunge', 'Reverse lunge', 'squat', 1, 'Step back and lower your back knee toward the floor, then return and switch legs.', { demo: 'Reverse_Lunge' }),
    ex('split-squat', 'Split squat', 'squat', 1, 'In a long staggered stance, drop your back knee straight down and drive back up.', true, { demo: 'Dumbbell_Split_Squat', demoNote: 'The demo holds dumbbells; do it with just your body weight.' }),
    ex('sumo-squat', 'Sumo squat', 'squat', 1, 'Take a wide stance with toes out and squat straight down between your heels.', { demo: 'Plie_Dumbbell_Squat', demoNote: 'Same wide, toes-out squat as the demo, without the dumbbell.' }),
    ex('backpack-goblet-squat', 'Backpack goblet squat', 'squat', 2, 'Hug a loaded backpack to your chest and squat deep with your chest up.', { demo: 'Kettlebell_Goblet_Squat', demoNote: 'Same move as the demo; hug the backpack where the kettlebell is.' }),
    ex('cossack-squat', 'Cossack squat', 'squat', 2, 'From a wide stance, shift down onto one bent leg while the other stays straight, then alternate.', { demo: 'Cossack_Squat' }),
    ex('walking-lunge', 'Walking lunge', 'squat', 2, 'Lunge forward and keep stepping through, alternating legs with control.', { demo: 'Bodyweight_Walking_Lunge' }),
    ex('pause-squat', 'Pause squat', 'squat', 2, 'Squat down, hold the bottom for two seconds, then stand up hard.', { demo: 'Bodyweight_Squat', demoNote: 'Same move as the demo, with a two-second pause at the bottom.' }),
    ex('lateral-lunge', 'Lateral lunge', 'squat', 2, 'Step wide to one side, sit back into that hip, push back to centre, and alternate sides.', { demo: 'Lateral_Lunge' }),
    ex('jump-squat', 'Jump squat', 'squat', 3, 'Squat down, explode up into a jump, and land softly back into the squat.', { demo: 'Jump_Squat' }),
    ex('jumping-lunge', 'Jumping lunge', 'squat', 3, 'From a lunge, jump and switch legs in the air, landing softly.', { demo: 'Alternating_Jump_Lunge' }),
    ex('backpack-split-squat', 'Backpack split squat', 'squat', 3, 'Wear a loaded backpack and drop your back knee straight down from a long stance.', true, { demo: 'Dumbbell_Split_Squat', demoNote: 'Same move as the demo; the backpack replaces the dumbbells.' }),
    ex('backpack-cossack-squat', 'Backpack Cossack squat', 'squat', 3, 'Hold a loaded backpack at your chest and shift deep side to side over each leg.', { demo: 'Cossack_Squat', demoNote: 'Same move as the demo; the backpack adds load.' }),
    ex('one-and-a-half-squat', '1.5-rep backpack squat', 'squat', 3, 'With a loaded backpack, squat down, rise halfway, sink again, then stand fully.', { demo: 'Bodyweight_Squat', demoNote: 'Same squat as the demo, with a backpack and an extra half rep at the bottom.' }),

    // Posterior chain
    ex('glute-bridge', 'Glute bridge', 'posterior', 1, 'Lie on your back with knees bent and drive your hips up by squeezing your glutes.', { demo: 'Glute_Bridge' }),
    ex('good-morning', 'Good morning', 'posterior', 1, 'Hands behind your head, hinge at the hips with a flat back, then stand tall.', { demo: 'Good_Morning', demoNote: 'The demo uses a barbell; keep your hands behind your head instead.' }),
    ex('superman-hold', 'Superman hold', 'posterior', 1, 'Lie face down and lift your arms, chest and legs off the floor and hold.', { demo: 'Superman', demoNote: "Lift into the demo's top position and hold it there." }),
    ex('bird-dog', 'Bird dog', 'posterior', 1, 'On hands and knees, reach one arm and the opposite leg long, then switch.', { demo: 'Bird_Dog' }),
    ex('donkey-kick', 'Donkey kick', 'posterior', 1, 'On hands and knees, press one bent leg up toward the ceiling with your glute.', true, { demo: 'Glute_Kickback' }),
    ex('single-leg-glute-bridge', 'Single-leg glute bridge', 'posterior', 2, 'Bridge up on one foot with the other leg extended, keeping your hips level.', true, { demo: 'Single-Leg_Glute_Bridge' }),
    ex('backpack-good-morning', 'Backpack good morning', 'posterior', 2, 'Wear a loaded backpack and hinge forward with a flat back until you feel your hamstrings.', { demo: 'Good_Morning', demoNote: 'Same move as the demo; wear the backpack instead of the bar.' }),
    ex('single-leg-rdl', 'Single-leg RDL', 'posterior', 2, 'Balance on one leg and hinge forward as the other leg reaches back, then stand.', true, { demo: 'Kettlebell_Single_Leg_Deadlift', demoNote: 'The demo holds a kettlebell; do it with just your body weight.' }),
    ex('backpack-glute-bridge', 'Backpack glute bridge', 'posterior', 2, 'Rest a loaded backpack on your hips and drive them up until your body is straight.', { demo: 'Glute_Bridge', demoNote: 'Same move as the demo; the backpack on your hips adds load.' }),
    ex('frog-pump', 'Frog pump', 'posterior', 2, 'Lie with the soles of your feet together and pump your hips up with your glutes.'),
    ex('backpack-single-leg-rdl', 'Backpack single-leg RDL', 'posterior', 3, 'Hold a loaded backpack and hinge on one leg with your hips square to the floor.', true, { demo: 'Kettlebell_Single_Leg_Deadlift', demoNote: 'Same move as the demo; hold the backpack instead of the kettlebell.' }),
    ex('backpack-single-leg-bridge', 'Backpack single-leg bridge', 'posterior', 3, 'Rest a loaded backpack on your hips and bridge up on one foot.', true, { demo: 'Single-Leg_Glute_Bridge', demoNote: 'Same move as the demo; the backpack on your hips adds load.' }),
    ex('backpack-staggered-rdl', 'Backpack staggered RDL', 'posterior', 3, 'With one foot slightly back and a backpack in hand, hinge over the front leg.', true),
    ex('slow-backpack-good-morning', 'Slow backpack good morning', 'posterior', 3, 'Wear a loaded backpack and take four seconds to hinge down before standing tall.', { demo: 'Good_Morning', demoNote: 'Same move as the demo with a backpack, done slower: four seconds down.' }),
    ex('backpack-bridge-march', 'Backpack bridge march', 'posterior', 3, 'Hold a bridge with a backpack on your hips and march one knee up at a time.'),

    // Push
    ex('wall-push-up', 'Wall push-up', 'push', 1, 'Hands on the wall at chest height, lower your chest to the wall and press away.', { demo: 'Wall_Push_Up' }),
    ex('knee-push-up', 'Knee push-up', 'push', 1, 'From your knees, lower your chest to the floor in one straight line and press up.', { demo: 'Pushups', demoNote: 'The demo is on its toes; do it from your knees.' }),
    ex('eccentric-knee-push-up', 'Slow knee push-up', 'push', 1, 'From your knees, take three seconds to lower your chest, then press up.', { demo: 'Pushups', demoNote: 'The demo is on its toes; do it from your knees and take three seconds down.' }),
    ex('kneeling-shoulder-tap', 'Kneeling shoulder taps', 'push', 1, 'In a plank on your knees, tap each shoulder with the opposite hand without rocking.'),
    ex('push-up', 'Push-up', 'push', 2, 'From a straight plank, lower your chest to the floor and press back up.', { demo: 'Pushups' }),
    ex('wide-push-up', 'Wide push-up', 'push', 2, 'Set your hands wider than your shoulders and do a full push-up.', { demo: 'Wide_Grip_Push-Up' }),
    ex('pike-push-up', 'Pike push-up', 'push', 2, 'With hips high in an upside-down V, bend your elbows to lower your head toward the floor.', { demo: 'Pike_Push-Up' }),
    ex('plank-shoulder-tap', 'Plank shoulder taps', 'push', 2, 'In a full plank, tap each shoulder with the opposite hand while your hips stay still.'),
    ex('backpack-floor-press', 'Backpack floor press', 'push', 2, 'Lie on your back and press a loaded backpack from your chest to straight arms.', { demo: 'Dumbbell_Floor_Press', demoNote: 'Same move as the demo; press one backpack with both hands.' }),
    ex('diamond-push-up', 'Diamond push-up', 'push', 3, 'Make a diamond with your hands under your chest and do a full push-up.', { demo: 'Diamond_Push-Up' }),
    ex('archer-push-up', 'Archer push-up', 'push', 3, 'With hands wide, lower toward one hand while the other arm stays straight, then alternate.', { demo: 'Archer_Push-Up' }),
    ex('backpack-push-up', 'Backpack push-up', 'push', 3, 'Wear a loaded backpack and do full push-ups with a rigid body.', { demo: 'Pushups', demoNote: 'Same move as the demo; the backpack adds load.' }),
    ex('explosive-push-up', 'Explosive push-up', 'push', 3, 'Lower under control, then push so hard your hands leave the floor.', { demo: 'Plyo_Push-up' }),
    ex('feet-up-pike-push-up', 'Feet-up pike push-up', 'push', 3, 'With your feet on a sturdy step or sofa edge and hips high, lower your head toward the floor and press.', { demo: 'Pike_Push-Up', demoNote: 'The demo keeps its feet on the floor; put yours up on a step.' }),

    // Pull
    ex('prone-y-raise', 'Prone Y raise', 'pull', 1, 'Lie face down and lift your arms off the floor in a Y with thumbs up.', { demo: 'Prone_Y_Raise' }),
    ex('prone-w-raise', 'Prone W raise', 'pull', 1, 'Lie face down, bend your arms into a W and squeeze your shoulder blades to lift them.', { demo: 'Prone_W_Raise' }),
    ex('reverse-snow-angel', 'Reverse snow angel', 'pull', 1, 'Lie face down and sweep your arms from your hips to overhead without touching the floor.'),
    ex('prone-swimmer', 'Prone swimmers', 'pull', 1, 'Lie face down with arms hovering and sweep them from overhead to your hips and back.'),
    ex('prone-lat-pull', 'Prone lat pull', 'pull', 1, 'Lie face down, reach overhead, then pull your elbows down to your ribs and squeeze.'),
    ex('backpack-row', 'Bent-over backpack row', 'pull', 2, 'Hinge forward with a flat back and row a loaded backpack to your belly.', { demo: 'Bent_Over_Barbell_Row', demoNote: 'Same move as the demo; row the backpack instead of a bar.' }),
    ex('single-arm-backpack-row', 'Single-arm backpack row', 'pull', 2, 'Brace one hand on your knee and row the backpack to your hip with the other.', true, { demo: 'Kettlebell_Bent_Over_Row', demoNote: 'Same move as the demo; row the backpack instead of a kettlebell.' }),
    ex('backpack-reverse-fly', 'Backpack reverse fly', 'pull', 2, 'Hinge forward holding the backpack straps and open your arms wide like wings.', { demo: 'Dumbbell_Reverse_Fly', demoNote: 'Same move as the demo; hold the backpack straps instead of dumbbells.' }),
    ex('backpack-curl', 'Backpack curl', 'pull', 2, 'Hold the backpack by its top handle and curl it to your shoulders with elbows pinned.', { demo: 'Barbell_Curl', demoNote: 'Same move as the demo; curl the backpack by its top handle.' }),
    ex('pause-backpack-row', 'Pause backpack row', 'pull', 3, 'Row a loaded backpack to your belly and hold the squeeze for two seconds.', { demo: 'Bent_Over_Barbell_Row', demoNote: 'Same move as the demo with a backpack, plus a two-second squeeze at the top.' }),
    ex('pause-single-arm-row', 'Paused single-arm row', 'pull', 3, 'Row the backpack to your hip with one arm and hold the top for two seconds.', true, { demo: 'Kettlebell_Bent_Over_Row', demoNote: 'Same move as the demo with a backpack, plus a two-second hold at the top.' }),
    ex('backpack-pullover', 'Backpack pullover', 'pull', 3, 'Lie on your back and pull a backpack from behind your head to over your chest with straight arms.', { demo: 'Straight-Arm_Dumbbell_Pullover', demoNote: 'Same arm path as the demo; lie on the floor and use the backpack.' }),
    ex('tempo-backpack-row', 'Tempo backpack row', 'pull', 3, 'Row a loaded backpack to your belly in one second and take four seconds to lower it.', { demo: 'Bent_Over_Barbell_Row', demoNote: 'Same move as the demo with a backpack, done slower: four seconds down.' }),
    ex('backpack-pendlay-row', 'Backpack Pendlay row', 'pull', 3, 'With a flat back parallel to the floor, row the backpack from the floor to your belly and set it down each rep.', { demo: 'Pendlay_Row', demoNote: 'Same move as the demo; the backpack replaces the barbell.' }),

    // Core
    ex('dead-bug', 'Dead bug', 'core', 1, 'On your back with arms and knees up, lower opposite arm and leg while your low back stays down.', { demo: 'Dead_Bug' }),
    ex('knee-plank', 'Knee plank', 'core', 1, 'Hold a forearm plank from your knees with your body in a straight line.', { demo: 'Modified_Plank' }),
    ex('reverse-crunch', 'Reverse crunch', 'core', 1, 'On your back, curl your knees toward your chest and lift your hips slightly off the floor.', { demo: 'Reverse_Crunch' }),
    ex('heel-taps', 'Heel taps', 'core', 1, 'Lie with knees bent, lift your shoulders, and reach side to side to tap your heels.', { demo: 'Alternate_Heel_Touchers' }),
    ex('forearm-plank', 'Forearm plank', 'core', 2, 'Hold a straight line from head to heels on your forearms and toes.', { demo: 'Plank' }),
    ex('side-plank', 'Side plank', 'core', 2, 'Stack your feet and hold your hips high on one forearm.', true, { demo: 'Side_Plank', demoNote: 'The demo props up on its hand; yours goes on your forearm.' }),
    ex('tuck-hollow-hold', 'Tucked hollow hold', 'core', 2, 'On your back with knees tucked, press your low back down and lift your shoulders.', { demo: 'Hollow_Body_Hold', demoNote: 'Same hold as the demo, with your knees tucked in.' }),
    ex('bicycle-crunch', 'Bicycle crunch', 'core', 2, 'Bring each elbow toward the opposite knee while the other leg extends.', { demo: 'Bicycle_Crunch' }),
    ex('bear-hold', 'Bear crawl hold', 'core', 2, 'On hands and toes with knees hovering an inch off the floor, hold still.', { demo: 'Bear_Crawl', demoNote: 'Same position as the bear crawl; hold it still instead of crawling.' }),
    ex('hollow-hold', 'Hollow hold', 'core', 3, 'Lie on your back, lift your legs and shoulders, and hold with your low back pinned down.', { demo: 'Hollow_Body_Hold' }),
    ex('hollow-rock', 'Hollow rocks', 'core', 3, 'Hold a hollow position and rock gently from shoulders to hips.', { demo: 'Hollow_Body_Hold', demoNote: 'Hold the same shape as the demo and rock gently from shoulders to hips.' }),
    ex('backpack-dead-bug', 'Backpack dead bug', 'core', 3, 'Press a backpack toward the ceiling and lower your legs one at a time without arching.', { demo: 'Dead_Bug', demoNote: 'Same move as the demo; press a backpack toward the ceiling.' }),
    ex('side-plank-hip-dip', 'Side plank hip dips', 'core', 3, 'In a side plank, lower your hip toward the floor and drive it back up.', true, { demo: 'Side_Plank', demoNote: 'On your forearm, dip your hip toward the floor and drive it back up.' }),
    ex('v-up', 'V-up', 'core', 3, 'Lift your straight legs and torso together to meet in a V, then lower slowly.', { demo: 'Jackknife_Sit-Up' }),

    // HIIT
    ex('jumping-jacks', 'Jumping jacks', 'hiit', 1, 'Jump your feet wide while your arms sweep overhead, then jump back in.', { demo: 'Jumping_Jacks' }),
    ex('shadowboxing', 'Shadowboxing', 'hiit', 1, 'Stay light on your feet and throw fast straight punches and hooks.'),
    ex('high-knees', 'High knees', 'hiit', 1, 'Run in place and drive your knees up to hip height.', { demo: 'High_Knees' }),
    ex('butt-kicks', 'Butt kicks', 'hiit', 1, 'Run in place and flick your heels up toward your glutes.', { demo: 'Butt_Kickers' }),
    ex('mountain-climbers', 'Mountain climbers', 'hiit', 2, 'In a plank, drive your knees toward your chest one after the other.', { demo: 'Mountain_Climbers' }),
    ex('skaters', 'Skaters', 'hiit', 2, 'Leap side to side, landing on one foot and swinging the other behind you.', { demo: 'Skater_Jump' }),
    ex('squat-thrusts', 'Squat thrusts', 'hiit', 2, 'Squat, place your hands down, jump your feet back to a plank and back in, then stand.', { demo: 'Burpee', demoNote: 'A squat thrust is the demo without the push-up and the jump: just stand up.' }),
    ex('plank-jacks', 'Plank jacks', 'hiit', 2, 'In a plank, jump your feet wide and back together without lifting your hips.', { demo: 'Plank_Jack' }),
    ex('burpees', 'Burpees', 'hiit', 3, 'Drop to a plank, jump your feet in, and explode up into a jump.', { demo: 'Burpee', demoNote: 'Fitmas burpees skip the push-up the demo does.' }),
    ex('push-up-burpees', 'Push-up burpees', 'hiit', 3, 'Drop to a plank, do a push-up, jump your feet in, and jump up.', { demo: 'Burpee' }),
    ex('tuck-jumps', 'Tuck jumps', 'hiit', 3, 'Jump high and pull your knees to your chest, landing softly.', { demo: 'Tuck_Jumps' }),
    ex('star-jumps', 'Star jumps', 'hiit', 3, 'Squat low, then explode up spreading your arms and legs into a star.', { demo: 'Star_Jump' }),
    ex('sprawls', 'Sprawls', 'hiit', 3, 'Drop your hips to the floor in a fast plank, then snap back up to standing.'),

    // Gentle cardio (light days)
    ex('step-jacks', 'Step jacks', 'gentle', 1, 'Step one foot out to the side as your arms rise, then alternate.', { demo: 'Jumping_Jacks', demoNote: 'Step one foot out at a time instead of jumping.' }),
    ex('fast-marching', 'Fast marching', 'gentle', 1, 'March in place at a brisk pace and swing your arms.', { demo: 'Marching_In_Place' }),
    ex('easy-shadowboxing', 'Easy shadowboxing', 'gentle', 1, 'Throw relaxed punches at an easy pace while you shift your weight.'),
    ex('marching-high-knees', 'Marching high knees', 'gentle', 1, 'March in place and lift each knee to hip height without jumping.', { demo: 'High_Knees', demoNote: 'March instead of running: one knee at a time, no jumping.' }),
    ex('step-back-burpees', 'Step-back burpees', 'gentle', 1, 'Place your hands down, step back to a plank one foot at a time, step in, and stand.', { demo: 'Burpee', demoNote: 'Step back and in one foot at a time, with no push-up and no jump.' }),
    ex('side-step-reach', 'Side step and reach', 'gentle', 1, 'Step side to side and reach the opposite arm overhead with each step.'),
  ],

  benchmarkDays: [1, 15, 30],
  benchmarks: [
    { id: 'pushups', name: 'Max push-ups', unit: 'reps', how: 'Do as many full push-ups as you can with good form, no rest at the top.' },
    { id: 'squats', name: 'Squats in 60 seconds', unit: 'reps', how: 'Count full-depth bodyweight squats in one minute.' },
    { id: 'plank', name: 'Plank hold', unit: 'sec', how: 'Hold a forearm plank until your hips sag or rise, and record the seconds.' },
    { id: 'deepSquat', name: 'Deep squat hold', unit: 'sec', how: 'Hold your deepest squat with heels down and record the seconds.' },
  ],

  coach: {
    savage: {
      idle: [
        'Day {day}. Twenty minutes. Get off your ass and press start.',
        'Your couch is not a training partner. Start the damn workout.',
        "You've spent longer picking what to watch. Twenty minutes. Go.",
        "Day {day} of {total}. Don't be a bitch about it. Press start.",
        'Excuses are loading. So is your workout. Only one of them wins today.',
        'The workout is ready. You are stalling. Fix that.',
      ],
      idleDone: [
        'Door {day} is open. Go drink some water, champ.',
        "That's the work. Now recover like you mean it.",
        'Done for today. Shut up and enjoy it until tomorrow.',
        "Don't get cocky. {left} to go, and every one wants a piece of you.",
        'You showed up. Tomorrow you do it again. No speeches.',
      ],
      start: [
        'Here we go. No whining from here on out.',
        'Twenty minutes, zero bullshit. Move.',
        'Phone down, heart rate up. Go.',
        'Clock is running. Your excuses can wait outside.',
        '{phase} phase. Warm up properly or I will hear about it.',
      ],
      work: [
        "Keep going. Don't be a bitch.",
        'That burn is the point. Shut up and finish the set.',
        'Nobody cares that it is hard. Do it anyway.',
        'Tighter form, more effort, less bitching.',
        "You're not dying. You're working. Keep moving.",
        'Stop negotiating with yourself. Finish it.',
        "Quit staring at the timer. It's not going any faster.",
        'Pretend someone bet against you. Prove them wrong, dammit.',
      ],
      rest: [
        "Breathe. Don't get comfy, this rest is short as hell.",
        "Shake it out. Next one's coming whether you like it or not.",
        'Rest is a loan. You pay it back in the next set.',
        'Catch your breath and lose the drama.',
        'Sip of water. Not a whole damn picnic.',
      ],
      pause: [
        'Paused. The workout is waiting. So am I. Impatiently.',
        'Take your second. Then get your ass back in there.',
        "Paused isn't quit. Don't make it quit.",
        'Doorbell? Fine. Hurry the hell up.',
      ],
      skip: [
        'Skipped. Bold move for someone who swore they were doing this.',
        "Skipping one? Fine. Don't make it a hobby.",
        "That one scared you. Noted. It'll be back.",
        'The skip button: last refuge of the half-assed. Next.',
      ],
      swap: [
        'Swapped. Different exercise, same suffering.',
        "New move. Don't think it's easier. It isn't.",
        'Fine, swap it. You still have to do the damn thing.',
        'Swap accepted. Excuse not accepted.',
      ],
      quit: [
        'Quitting? The couch thanks you for your loyalty.',
        'Walking away mid-workout. Tomorrow-you is pissed.',
        'You can quit. Your progress quits with you.',
        'Bail now and you start the next one owing me.',
      ],
      done: [
        "Day {day} done. That's how it's fucking done.",
        "Finished. You didn't fold. Respect.",
        'Twenty minutes, paid in full. Go shower, you earned it.',
        "{streak} in a row. Don't you dare break it now.",
        'Door {day} open. {left} to go. Keep that energy.',
      ],
      missedYesterday: [
        "Yesterday you ghosted me. Today you don't get to.",
        'Missed one. Once is a slip. Twice is a pattern. Move.',
        'Yesterday is gone. Make it up, and show up today too.',
        "You skipped yesterday. Let's not make it a damn tradition.",
      ],
      streak: [
        '{streak} days straight. Look at you, not quitting.',
        "{streak} in a row. Don't get soft now.",
        'Streak at {streak}. Breaking it would be a real bitch move.',
        '{streak} days. Momentum is a hell of a drug. Keep using.',
      ],
      locked: [
        'Locked. Day {day} opens when it opens. Patience, animal.',
        'Nice try. This door stays shut until its day.',
        "Can't do tomorrow's workout today. Do today's, smartass.",
        'Locked. Eager is good. Rushing is dumb as hell.',
      ],
      lightDay: [
        'Light day. Lighter, not optional. Get moving.',
        "Easy day doesn't mean lazy day. Twenty minutes, go.",
        'Recovery day. Move gently. Still no damn excuses.',
        "Light day. Your body gets a break. Your discipline doesn't.",
      ],
      preStart: [
        'Not started yet. Do the practice run and quit overthinking.',
        'Countdown is on. Sleep, eat, and stop pre-loading excuses.',
        'Take a practice run so day one does not wreck your ass.',
        "It's coming whether you're ready or not. Get ready.",
      ],
      finale: [
        'Thirty days. You actually fucking did it.',
        "Fitmas complete. You weren't a bitch about it. Proud of you.",
        'Thirty doors. Zero excuses that stuck. Hell yes.',
        "It's done. Remember this next time you think you can't.",
      ],
      overShort: [
        "The month ended. Your excuses didn't. Run it again and open every damn door.",
        "Time's up. Some doors stayed shut. Go again and finish what you started.",
      ],
      makeup: [
        'Making up a missed day. Late, but not a quitter. Go.',
        'Late beats never. Get this damn door open.',
        'Catch-up time. Better late than full of shit.',
        'Paying off old debt. Every rep counts. Move.',
      ],
      // Sent by a friend; shown as "<sender> says: <line>". {name} is the receiver's name.
      nudge: [
        "{name}, I trained today. You didn't. Get your ass moving.",
        'Hey {name}, your streak is crying. Twenty damn minutes. Go.',
        '{name}, stop scrolling and press start, you lazy shit.',
        "Your workout is waiting, {name}. Don't be a bitch about it.",
      ],
    },
    clean: {
      idle: [
        'Day {day}. Twenty minutes. Up you get and press start.',
        'Your couch is not a training partner. Start the workout.',
        "You've spent longer picking what to watch. Twenty minutes. Go.",
        "Day {day} of {total}. Don't overthink it. Press start.",
        'Excuses are loading. So is your workout. Only one of them wins today.',
        'The workout is ready. You are stalling. Fix that.',
      ],
      idleDone: [
        'Door {day} is open. Go drink some water, champ.',
        "That's the work. Now recover like you mean it.",
        'Done for today. Enjoy it until tomorrow.',
        "Don't get cocky. {left} to go, and every one wants a piece of you.",
        'You showed up. Tomorrow you do it again. No speeches.',
      ],
      start: [
        'Here we go. No whining from here on out.',
        'Twenty minutes, zero nonsense. Move.',
        'Phone down, heart rate up. Go.',
        'Clock is running. Your excuses can wait outside.',
        '{phase} phase. Warm up properly or I will hear about it.',
      ],
      work: [
        "Keep going. Don't you dare fold.",
        'That burn is the point. Finish the set.',
        'Nobody cares that it is hard. Do it anyway.',
        'Tighter form, more effort, less complaining.',
        "You're not dying. You're working. Keep moving.",
        'Stop negotiating with yourself. Finish it.',
        "Quit staring at the timer. It's not going any faster.",
        'Pretend someone bet against you. Prove them wrong.',
      ],
      rest: [
        "Breathe. Don't get comfy, this rest is short.",
        "Shake it out. Next one's coming whether you like it or not.",
        'Rest is a loan. You pay it back in the next set.',
        'Catch your breath and lose the drama.',
        'Sip of water. Not a whole picnic.',
      ],
      pause: [
        'Paused. The workout is waiting. So am I. Impatiently.',
        'Take your second. Then get back in there.',
        "Paused isn't quit. Don't make it quit.",
        'Doorbell? Fine. Hurry up.',
      ],
      skip: [
        'Skipped. Bold move for someone who swore they were doing this.',
        "Skipping one? Fine. Don't make it a hobby.",
        "That one scared you. Noted. It'll be back.",
        'The skip button: last refuge of the half-hearted. Next.',
      ],
      swap: [
        'Swapped. Different exercise, same suffering.',
        "New move. Don't think it's easier. It isn't.",
        'Fine, swap it. You still have to do the thing.',
        'Swap accepted. Excuse not accepted.',
      ],
      quit: [
        'Quitting? The couch thanks you for your loyalty.',
        'Walking away mid-workout. Tomorrow-you is not impressed.',
        'You can quit. Your progress quits with you.',
        'Bail now and you start the next one owing me.',
      ],
      done: [
        "Day {day} done. That's how it's done.",
        "Finished. You didn't fold. Respect.",
        'Twenty minutes, paid in full. Go shower, you earned it.',
        "{streak} in a row. Don't you dare break it now.",
        'Door {day} open. {left} to go. Keep that energy.',
      ],
      missedYesterday: [
        "Yesterday you ghosted me. Today you don't get to.",
        'Missed one. Once is a slip. Twice is a pattern. Move.',
        'Yesterday is gone. Make it up, and show up today too.',
        "You skipped yesterday. Let's not make it a tradition.",
      ],
      streak: [
        '{streak} days straight. Look at you, not quitting.',
        "{streak} in a row. Don't get soft now.",
        'Streak at {streak}. Breaking it now would be a sad move.',
        '{streak} days. Momentum is a powerful thing. Keep using it.',
      ],
      locked: [
        'Locked. Day {day} opens when it opens. Patience.',
        'Nice try. This door stays shut until its day.',
        "Can't do tomorrow's workout today. Do today's, clever clogs.",
        'Locked. Eager is good. Rushing is silly.',
      ],
      lightDay: [
        'Light day. Lighter, not optional. Get moving.',
        "Easy day doesn't mean lazy day. Twenty minutes, go.",
        'Recovery day. Move gently. Still no excuses.',
        "Light day. Your body gets a break. Your discipline doesn't.",
      ],
      preStart: [
        'Not started yet. Do the practice run and quit overthinking.',
        'Countdown is on. Sleep, eat, and stop pre-loading excuses.',
        'Take a practice run so day one does not flatten you.',
        "It's coming whether you're ready or not. Get ready.",
      ],
      finale: [
        'Thirty days. You actually did it.',
        'Fitmas complete. You never folded. Proud of you.',
        'Thirty doors. Zero excuses that stuck. Yes.',
        "It's done. Remember this next time you think you can't.",
      ],
      overShort: [
        'The month ended with doors still shut. Run it again and open every one.',
        "Time's up. Go again and finish what you started.",
      ],
      makeup: [
        'Making up a missed day. Late, but not a quitter. Go.',
        'Late beats never. Get this door open.',
        'Catch-up time. Better late than never.',
        'Paying off old debt. Every rep counts. Move.',
      ],
      // Same lines as savage at the same index, minus the swearing.
      nudge: [
        "{name}, I trained today. You didn't. Get moving.",
        'Hey {name}, your streak is crying. Twenty minutes. Go.',
        '{name}, stop scrolling and press start.',
        "Your workout is waiting, {name}. Don't overthink it.",
      ],
    },
  },
};
