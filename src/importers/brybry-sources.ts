export const BRYBRY_BASE_URL = 'https://pokemon.brybry.ch/masters';

export const BRYBRY_FILES = [
  'data/proto/Ability.json',
  'data/proto/AbilityPanel.json',
  'data/proto/AbilityReleaseCondition.json',
  'data/proto/Monster.json',
  'data/proto/MonsterBase.json',
  'data/proto/Move.json',
  'data/proto/MoveAndPassiveSkillDigit.json',
  'data/proto/PassiveSkillChild.json',
  'data/proto/Trainer.json',
  'data/proto/TrainerBase.json',
  'data/proto/TrainerExRole.json',
  'data/proto/TeamSkill.json',
  'data/lsd/monster_name_en.json',
  'data/lsd/ability_name_en.json',
  'data/lsd/move_description_en.json',
  'data/lsd/move_description_parts_en.json',
  'data/lsd/move_name_en.json',
  'data/lsd/move_target_type_en.json',
  'data/lsd/motif_type_name_en.json',
  'data/lsd/passive_skill_description_en.json',
  'data/lsd/passive_skill_description_parts_en.json',
  'data/lsd/passive_skill_name_en.json',
  'data/lsd/passive_skill_name_parts_en.json',
  'data/lsd/passive_skill_and_move_number_en.json',
  'data/lsd/tag_name_with_prepositions_en.json',
  'data/lsd/team_skill_effect_en.json',
  'data/lsd/team_skill_tag_en.json',
  'data/lsd/trainer_name_en.json',
  'data/lsd/trainer_verbose_name_en.json',
  'data/locales/en/common.json',
  'data/custom/version_release_dates.json',
] as const;

export function localStructuredFilename(remotePath: string): string {
  return remotePath.replaceAll('/', '__');
}
