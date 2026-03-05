'use strict';

const axios = require('axios');

const GRAPH_BASE = 'https://graph.microsoft.com/v1.0';

/**
 * Fetch the signed-in user's profile from Microsoft Graph.
 * @param {string} accessToken
 */
async function getUserProfile(accessToken) {
  const { data } = await axios.get(`${GRAPH_BASE}/me`, {
    headers: { Authorization: `Bearer ${accessToken}` },
    params: { $select: 'id,displayName,mail,userPrincipalName,jobTitle,department' },
  });
  return data;
}

/**
 * Check whether the signed-in user is a member of specific groups.
 * Uses POST /me/checkMemberGroups — returns only the IDs the user belongs to.
 *
 * @param {string} accessToken
 * @param {string[]} groupIds  Object IDs of groups to check
 * @returns {Promise<string[]>} Subset of groupIds the user is a member of
 */
async function checkMemberGroups(accessToken, groupIds) {
  const { data } = await axios.post(
    `${GRAPH_BASE}/me/checkMemberGroups`,
    { groupIds },
    { headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' } }
  );
  // data.value is the array of matched group IDs
  return data.value || [];
}

/**
 * Convenience: return true if the user is a member of the single required group.
 * @param {string} accessToken
 * @param {string} requiredGroupId
 */
async function isUserInGroup(accessToken, requiredGroupId) {
  const matched = await checkMemberGroups(accessToken, [requiredGroupId]);
  return matched.includes(requiredGroupId);
}

module.exports = { getUserProfile, checkMemberGroups, isUserInGroup };
