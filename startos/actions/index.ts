import { sdk } from '../sdk'
import { configureServer } from './configureServer'
import { editGameRules } from './editGameRules'
import { exportGameRules } from './exportGameRules'
import { gameRulesJson } from './gameRulesJson'
import { getServerInfo } from './getServerInfo'
import { manageAdmins } from './manageAdmins'
import { manageWhitelist } from './manageWhitelist'
import { performance } from './performance'
import { runConsoleCommand } from './runConsoleCommand'
import { backupWorld } from './worlds/backupWorld'
import { deleteWorld } from './worlds/deleteWorld'
import { importWorld } from './worlds/importWorld'
import { newWorld } from './worlds/newWorld'
import { switchWorld } from './worlds/switchWorld'

export const actions = sdk.Actions.of()
  // Setup
  .addAction(configureServer)
  // Worlds
  .addAction(switchWorld)
  .addAction(newWorld)
  .addAction(backupWorld)
  .addAction(importWorld)
  .addAction(deleteWorld)
  // Game
  .addAction(editGameRules)
  .addAction(gameRulesJson)
  .addAction(exportGameRules)
  .addAction(performance)
  .addAction(runConsoleCommand)
  // Players
  .addAction(manageWhitelist)
  .addAction(manageAdmins)
  // Info
  .addAction(getServerInfo)
