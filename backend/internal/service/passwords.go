package service

import "strings"

// commonPasswords are widely used passwords of eight or more characters,
// drawn from public breach lists. Shorter ones fail the length rule first.
var commonPasswords = func() map[string]bool {
	list := []string{
		"password", "password1", "password12", "password123", "password1234", "passw0rd",
		"p@ssw0rd", "p@ssword", "12345678", "123456789", "1234567890", "12341234", "11111111",
		"00000000", "88888888", "87654321", "123123123", "1q2w3e4r", "1q2w3e4r5t", "qwertyui",
		"qwerty123", "qwerty1234", "qwertyuiop", "asdfghjk", "asdfghjkl", "zxcvbnm1", "iloveyou",
		"iloveyou1", "sunshine", "princess", "football", "baseball", "superman", "starwars",
		"whatever", "trustno1", "welcome1", "welcome123", "letmein1", "admin123", "administrator",
		"changeme", "abc12345", "abcd1234", "aa123456", "computer", "internet", "michael1",
		"jennifer", "corvette", "mercedes", "chocolate", "butterfly", "liverpool", "manchester",
		"arsenal1", "chelsea1", "football1", "basketball", "pokemon1", "minecraft", "hello123",
		"master123", "monkey123", "dragon123", "shadow123", "qazwsxedc", "1qaz2wsx", "zaq12wsx",
		"q1w2e3r4", "q1w2e3r4t5", "secret123", "test1234", "testtest", "nibbl123", "nibblpass",
		"restaurant", "restaurant1", "letmein123", "default1", "guest123", "summer2024",
		"summer2025", "summer2026", "winter2025", "winter2026", "ghana123", "accra123",
	}
	m := make(map[string]bool, len(list))
	for _, p := range list {
		m[p] = true
	}
	return m
}()

// commonPassword reports a password from the common list, or one made of a
// single repeated character or a straight run like "abcdefgh" or "98765432".
func commonPassword(pw string) bool {
	lower := strings.ToLower(pw)
	if commonPasswords[lower] {
		return true
	}
	same, up, down := true, true, true
	for i := 1; i < len(lower); i++ {
		d := int(lower[i]) - int(lower[i-1])
		same = same && d == 0
		up = up && d == 1
		down = down && d == -1
	}
	return same || up || down
}
