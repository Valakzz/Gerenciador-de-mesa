export class FoodRepository {
  constructor(database) {
    this.database = database;
  }

  async getFood() {
    const result = await this.database.query("SELECT * FROM comidas WHERE ativa = TRUE ORDER BY id");
    return result.rows;
  }

  async getFoodById(id) {
    const result = await this.database.query("SELECT * FROM comidas WHERE id = $1 AND ativa = TRUE", [id]);
    return result.rows;
  }
}
