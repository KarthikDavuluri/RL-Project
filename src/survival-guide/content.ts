/** Static offline handbook. Rule-based: the emergency type selects predefined instructions. No AI involved. */
import type { EmergencyCategory } from '@/types'
import { GUIDE_TE } from './content.te'
import { GUIDE_HI } from './content.hi'
export interface GuideSection { id: string; title: string; summary: string; before?: string[]; during: string[]; after?: string[]; warnings?: string[] }

export const GUIDE: GuideSection[] = [
  { id: 'earthquake', title: 'Earthquake safety', summary: 'Drop, cover and hold on. Most injuries come from falling objects.',
    before: ['Secure heavy furniture and gas appliances.', 'Know the safe spots in each room (under sturdy tables, away from windows).', 'Keep a go-bag with water, torch, radio, first-aid kit, documents.'],
    during: ['DROP to hands and knees, take COVER under a sturdy table or beside an interior wall, HOLD ON.', 'Stay away from windows, mirrors, heavy shelves and exterior walls.', 'If outdoors move to open ground away from buildings, trees, power lines.', 'In a vehicle stop in a clear area and stay inside.', 'Do NOT use elevators.'],
    after: ['Expect aftershocks – drop, cover, hold on again.', 'Check yourself and others for injuries; give first aid.', 'If you smell gas or hear hissing, open windows, leave and do not use switches or flames.', 'Leave damaged buildings. Use the SOS button if you need help.'], warnings: ['Do not re-enter damaged buildings.'] },
  { id: 'flood', title: 'Flood safety', summary: 'Move to higher ground early. Never walk or drive through floodwater.',
    before: ['Know your evacuation route and nearest shelter (see the Shelters page).', 'Move valuables and documents to a higher level.'],
    during: ['Move immediately to higher ground; do not wait for instructions if water is rising.', 'Never walk through moving water – 15 cm can knock you down; 60 cm can float a car.', 'Avoid bridges over fast water.', 'Switch off electricity at the main if safe to do so; stay away from downed lines.', 'If trapped in a building go to the highest floor; do not enter a closed attic. Signal from a window.'],
    after: ['Floodwater is contaminated – avoid contact, wash thoroughly.', 'Boil or purify all drinking water.', 'Discard food that touched floodwater.', 'Do not return until authorities say it is safe.'], warnings: ['Turn around, don’t drown.'] },
  { id: 'fire', title: 'Fire safety', summary: 'Get out, stay out. Smoke kills faster than flames.',
    during: ['Alert everyone and leave immediately; do not collect belongings.', 'Stay low under smoke; cover mouth with a damp cloth.', 'Check doors with the back of your hand – if hot, use another exit.', 'Close doors behind you to slow the fire.', 'If clothes catch fire: STOP, DROP and ROLL.', 'If trapped: seal door gaps with wet cloth, signal from a window, use SOS.'],
    after: ['Do not re-enter until declared safe.', 'Seek medical help for burns: cool with clean running water for 20 minutes; do not apply ice, butter or creams.'], warnings: ['Never use water on an electrical or oil fire.'] },
  { id: 'collapse', title: 'Building collapse safety', summary: 'Protect your airway, conserve energy and make noise to be found.',
    during: ['Cover your mouth and nose with cloth to limit dust.', 'Do not light matches or lighters – gas may be present.', 'Tap on a pipe or wall, or use a whistle. Shout only as a last resort (it makes you inhale dust).', 'Do not move around in dust; stay still to avoid disturbing unstable debris.', 'Conserve phone battery: lower brightness, disable features you do not need; keep the SOS queued.'],
    after: ['When rescued, report others who may be trapped and their last known location.'], warnings: ['Crush injuries can cause sudden deterioration after release – always seek medical care.'] },
  { id: 'firstaid', title: 'First-aid basics', summary: 'Check danger, response, breathing. Stop bleeding. Keep warm.',
    during: ['SAFETY: make sure the area is safe for you.', 'RESPONSE: tap shoulders and shout. No response + not breathing normally → start CPR.', 'CPR (adult): 30 chest compressions (centre of chest, 5–6 cm deep, 100–120/min) then 2 rescue breaths; continue until help arrives.', 'BLEEDING: apply firm direct pressure with clean cloth; do not remove soaked pads – add more on top; raise the limb if no fracture.', 'BURNS: cool under clean running water 20 min, cover loosely with clean non-fluffy material.', 'FRACTURE: immobilise in the position found; do not straighten.', 'SHOCK: lay down, raise legs if no injury, keep warm, do not give food or drink.', 'CHOKING (adult): 5 back blows, then 5 abdominal thrusts, alternate.'],
    warnings: ['This is a basic guide, not a substitute for training.'] },
  { id: 'water', title: 'Water purification', summary: 'Unsafe water is a leading cause of illness after disasters.',
    during: ['Best: bring water to a rolling boil for 1 minute (3 minutes above 2000 m).', 'Chlorine tablets/drops: follow the label; typically wait 30 minutes.', 'No chemicals: unscented household bleach (5–9%) – 2 drops per litre of clear water, wait 30 minutes (double dose if cloudy).', 'Cloudy water: filter through clean cloth first.', 'Store in clean, covered containers. Allow 3 litres per person per day.'], warnings: ['Do not drink floodwater or water with fuel/chemical smell.'] },
  { id: 'food', title: 'Food safety', summary: 'When in doubt, throw it out.',
    during: ['Eat perishable food first; keep fridge/freezer closed (fridge ≈ 4 h, full freezer ≈ 48 h).', 'Discard food above 4 °C for more than 2 hours.', 'Never eat food that touched floodwater; cans must be washed and disinfected.', 'Wash hands with safe water and soap before eating or preparing food.', 'Ration: prioritise children, elderly and the injured; keep water intake up.'] },
  { id: 'shelter', title: 'Emergency shelter guidance', summary: 'Go to an official shelter when possible; otherwise improvise safely.',
    during: ['Use the Shelters page to find the nearest shelter from your device location (works offline).', 'Bring ID, medication, water, phone + power bank, blanket.', 'Register on arrival so rescuers can account for you.', 'Improvised shelter: choose high, dry ground away from slopes, rivers, damaged structures; insulate from the ground; keep ventilation if using any heat source.', 'Never use generators, grills or stoves indoors (carbon monoxide).'] },
  { id: 'comms', title: 'Emergency communication procedures', summary: 'Your SOS is saved locally and sent whenever a communication node is reachable.',
    during: ['Press SOS and fill in what you can – even a minimal alert is saved and queued.', 'Check the status bar: Bluetooth / LoRa / Mesh. “Stored locally” means no node was reachable yet.', 'Stay in the same place if safe, or move toward higher ground / open sky to reach relays.', 'Keep your phone charged: enable battery saver, reduce screen brightness.', 'Never treat an SOS as delivered until the status shows Received by Command Center or Acknowledged.', 'Use the whistle signal: 3 blasts = distress.'] },
]

/** Rule-based lookup: category -> ordered list of section ids shown by the assistance panel. */
export const CATEGORY_GUIDE: Record<EmergencyCategory, string[]> = {
  MEDICAL: ['firstaid', 'comms'], FIRE: ['fire', 'firstaid', 'comms'], FLOOD: ['flood', 'water', 'shelter', 'comms'], EARTHQUAKE: ['earthquake', 'firstaid', 'collapse', 'comms'],
  BUILDING_COLLAPSE: ['collapse', 'firstaid', 'comms'], TRAPPED_PERSON: ['collapse', 'firstaid', 'comms'], FOOD_WATER: ['water', 'food', 'shelter', 'comms'], OTHER: ['comms', 'shelter', 'firstaid'],
}
export const guideFor = (lang: 'en' | 'te' | 'hi'): GuideSection[] => (lang === 'te' ? GUIDE_TE : lang === 'hi' ? GUIDE_HI : GUIDE)
export const sectionById = (id: string, lang: 'en' | 'te' | 'hi' = 'en') => guideFor(lang).find((g) => g.id === id)
